import type { Pool } from "pg";
import { createPool } from "../pg-pool";
import { HELD_BLOCKS } from "./blocks";
import type { ChainBlock } from "./events";
import type { BlocksRead, PendingRead } from "./feed";
import type { MovementsRead } from "./movements";

/**
 * More rows than our node's mempool can hold at all. Reaching it is a read we do not understand, and
 * a cut list would leave transactions out in silence, so it fails like any other bad read.
 */
const MAX_PENDING_ROWS = 20_000;

/** One statement, so the blocks and our node's tip are of the same moment. */
const BLOCKS_SQL = `
  SELECT
    (SELECT json_agg(b) FROM (
       SELECT height, hash, prev_hash AS "prevHash", timestamp, tx_count AS "txCount"
         FROM block ORDER BY height DESC LIMIT ${HELD_BLOCKS}) b) AS blocks,
    (SELECT json_build_object('height', height, 'hash', hash, 'seenAt', seen_at)
       FROM mempool_tip_seen ORDER BY seen_at DESC LIMIT 1) AS node_tip`;

/**
 * One statement again: a poll is counted on the span after its rows are written, so a span and rows
 * from two moments could vouch for a row that was not read.
 */
const PENDING_SQL = `
  SELECT
    (SELECT json_build_object('id', id, 'startedAt', started_at, 'lastPollAt', last_poll_at,
                              'closedAt', closed_at, 'polls', polls)
       FROM mempool_watch_span ORDER BY id DESC LIMIT 1) AS span,
    (SELECT coalesce(json_agg(t), '[]') FROM (
       SELECT txid, first_seen AS "firstSeen", first_polled_at AS "firstPolledAt",
              size_bytes AS "sizeBytes", fee_zat AS "feeZat", kind
         FROM mempool_tx WHERE first_polled_at >= $1 LIMIT ${MAX_PENDING_ROWS + 1}) t) AS rows`;

/**
 * What one block did to every address, or post-quantum lock, it touched. One block a statement: over a
 * range of heights the planner expects far more rows than there are, and reads for seconds. The
 * follower writes a block with its resolved inputs in one transaction, so a block found here is whole;
 * the hash and the count of transactions are read beside it to hold it to that.
 */
export const MOVEMENTS_SQL = `
  WITH io AS MATERIALIZED (
    SELECT t.txid, t.is_coinbase, i.io, i.address, i.pq_lock, i.value_zat
      FROM tx t JOIN tx_transparent_io i ON i.txid = t.txid
     WHERE t.block_height = $1)
  SELECT
    (SELECT hash FROM block WHERE height = $1) AS hash,
    (SELECT count(*)::int FROM tx WHERE block_height = $1) AS "txCount",
    (SELECT count(*)::int FROM io WHERE io = 'in' AND value_zat IS NULL) AS "unresolvedInputs",
    (SELECT coalesce(json_agg(m), '[]') FROM (
       SELECT coalesce(address, pq_lock) AS key, txid, is_coinbase AS coinbase,
              coalesce(sum(value_zat) FILTER (WHERE io = 'out'), 0) AS "receivedZat",
              coalesce(sum(value_zat) FILTER (WHERE io = 'in'), 0) AS "sentZat"
         FROM io WHERE address IS NOT NULL OR pq_lock IS NOT NULL
        GROUP BY 1, 2, 3 ORDER BY 2, 1) m) AS movements`;

/**
 * One connection per read. The time limit is set on both sides: when the disk stalls, the server's
 * own can fail to fire, and a read that never returns would hold its channel for ever.
 */
export function streamPool(databaseUrl: string | undefined): Pool {
  return createPool(databaseUrl, {
    max: 3,
    statement_timeout: 3_000,
    query_timeout: 3_000,
    connectionTimeoutMillis: 3_000,
  });
}

export class StreamReader {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  async blocks(): Promise<BlocksRead> {
    const { rows } = await this.pool.query<{
      blocks: BlocksRead["blocks"] | null;
      node_tip: BlocksRead["nodeTip"];
    }>(BLOCKS_SQL);
    return { blocks: rows[0]!.blocks ?? [], nodeTip: rows[0]!.node_tip };
  }

  async pending(since: number): Promise<PendingRead> {
    const { rows } = await this.pool.query<PendingRead>(PENDING_SQL, [since]);
    const read = rows[0]!;
    if (read.rows.length > MAX_PENDING_ROWS) throw new Error("too many pending rows in one read");
    return { span: read.span, rows: read.rows };
  }

  /** Null when the block has left the chain since it was asked for. */
  async movements(block: ChainBlock): Promise<MovementsRead | null> {
    const { rows } = await this.pool.query<
      MovementsRead & { hash: string | null; txCount: number }
    >(MOVEMENTS_SQL, [block.height]);
    const { hash, txCount, movements, unresolvedInputs } = rows[0]!;
    if (hash !== block.hash) return null;
    if (txCount !== block.txCount) {
      throw new Error(
        `block ${block.height} has ${block.txCount} transactions, the index ${txCount}`,
      );
    }
    return { movements, unresolvedInputs };
  }
}
