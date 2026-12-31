import type { Pool } from "pg";
import { CROSSCHAIN_PROTOCOLS, SETTLEMENT_ASSETS } from "@/domain";
import { ChainIndexStore } from "../chain-index-store";
import type { PaidOutput, SpentOutput, TransparentSide } from "../mempool-transparent";
import { createPool } from "../pg-pool";
import { rowToTransfer, TRANSFER_COLUMNS, type TransferRow } from "../postgres-crosschain-store";
import type { V1TransactionListItem } from "../v1/dto";
import { toTransactionListItem, toTransfer } from "../v1/map";
import { HELD_BLOCKS } from "./blocks";
import type { ChainBlock } from "./events";
import type { BlocksRead, PendingRead } from "./feed";
import type { MovementsRead } from "./movements";
import type { HeldRead, Owned } from "./payments";
import type { SwapsRead } from "./swaps";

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
const SPAN_SQL = `
    (SELECT json_build_object('id', id, 'startedAt', started_at, 'lastPollAt', last_poll_at,
                              'closedAt', closed_at, 'polls', polls)
       FROM mempool_watch_span ORDER BY id DESC LIMIT 1) AS span`;
const PENDING_SQL = `
  SELECT ${SPAN_SQL},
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
 * What our node holds, and what left it but is still kept beside it (`mempool-transparent.ts`), with
 * what our index says of each: all of one moment, or a transaction mined just now would look dropped.
 * Without those mined at or below a height the stream told of a while ago: an hour of a flood is far more than our node holds at once. One
 * probe a row (`LATERAL`, `LIMIT`): these tables keep every transaction there ever was.
 */
export const HELD_SQL = `
  SELECT ${SPAN_SQL},
    (SELECT coalesce(json_agg(h), '[]') FROM (
       SELECT m.txid, m.first_seen AS "firstSeen", m.gone_at AS "goneAt",
              EXISTS (SELECT 1 FROM mempool_transparent s WHERE s.txid = k.txid) AS stored,
              x.height AS "minedHeight", x.hash AS "minedHash",
              (SELECT coalesce(b.received_at, 0) FROM block b
                WHERE b.height = m.gone_tip_height + 1) AS "goneBlockAt"
         FROM ((SELECT txid FROM mempool_tx WHERE gone_at IS NULL LIMIT ${MAX_PENDING_ROWS + 1})
               UNION SELECT txid FROM mempool_transparent) k
         JOIN LATERAL (SELECT * FROM mempool_tx WHERE txid = k.txid LIMIT 1) m ON true
         LEFT JOIN LATERAL (
           SELECT b.height, b.hash FROM tx t JOIN block b ON b.height = t.block_height
            WHERE t.txid = k.txid LIMIT 1) x ON true
        WHERE m.gone_at IS NULL OR x.height IS NULL
           OR x.height > $1
        ORDER BY m.first_polled_at) h) AS rows`;

/**
 * Whose each spent output is, in the order asked. The `LIMIT` keeps it one index probe an output: as a
 * plain join, the planner may think a scan of the whole table cheaper.
 */
export const OWNERS_SQL = `
  SELECT o.txid IS NOT NULL AS found, coalesce(o.address, o.pq_lock) AS "to", o.value_zat AS zat
    FROM unnest($1::text[], $2::int[]) WITH ORDINALITY AS a(txid, vout, place)
    LEFT JOIN LATERAL (
      SELECT i.txid, i.address, i.pq_lock, i.value_zat FROM tx_transparent_io i
       WHERE i.txid = a.txid AND i.io = 'out' AND i.ordinal = a.vout LIMIT 1) o ON true
   ORDER BY a.place`;

/** Swaps written lately among the recent ones, without the protocols' own settlement legs. */
export const SWAPS_SQL = `
  SELECT ${TRANSFER_COLUMNS} FROM crosschain_transfer
   WHERE timestamp >= $1 AND updated_at >= $2 AND counterpart_asset <> ALL($3)
   LIMIT ${MAX_PENDING_ROWS + 1}`;

/** Our poller's last answer from each protocol; one we do not ask has none. */
const VENUES_SQL = `
  SELECT key, (state ->> 'lastSuccessAt')::float8 AS "lastSuccessAt" FROM ingest_state
   WHERE key = ANY($1) AND state ->> 'lastSuccessAt' IS NOT NULL`;

/**
 * A connection for every read loop, two for the one that reads a block's transactions, so that a read
 * that hangs holds back its own channel alone. The time limit is set on both sides: when the disk stalls, the server's
 * own can fail to fire, and a read that never returns would hold its channel for ever.
 */
export function streamPool(databaseUrl: string | undefined): Pool {
  return createPool(databaseUrl, {
    max: 7,
    statement_timeout: 3_000,
    query_timeout: 3_000,
    connectionTimeoutMillis: 3_000,
    // Compiling a statement that runs every second costs more than it saves.
    options: "-c jit=off",
  });
}

export class StreamReader {
  readonly #index: ChainIndexStore;

  constructor(private readonly pool: Pool) {
    this.#index = new ChainIndexStore(pool);
  }

  /** The hash of block 1, which tells one chain from another. Null while there is none. */
  async firstBlock(): Promise<string | null> {
    const { rows } = await this.pool.query<{ hash: string }>(
      "SELECT hash FROM block WHERE height = 1",
    );
    return rows[0]?.hash ?? null;
  }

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

  async held(minedAbove: number): Promise<HeldRead> {
    const { rows } = await this.pool.query<HeldRead>(HELD_SQL, [minedAbove]);
    const read = rows[0]!;
    if (read.rows.filter((row) => row.goneAt === null).length > MAX_PENDING_ROWS) {
      throw new Error("too many held rows in one read");
    }
    return { span: read.span, rows: read.rows };
  }

  async sides(txids: readonly string[]): Promise<({ txid: string } & TransparentSide)[]> {
    const { rows } = await this.pool.query<{
      txid: string;
      spends: SpentOutput[];
      pays: PaidOutput[];
    }>("SELECT txid, spends, pays FROM mempool_transparent WHERE txid = ANY($1::text[])", [txids]);
    return rows;
  }

  /** Whose each of these outputs is; null for one our index does not hold. */
  async owners(outputs: readonly SpentOutput[]): Promise<(Owned | null)[]> {
    const { rows } = await this.pool.query<{ found: boolean; to: string | null; zat: number }>(
      OWNERS_SQL,
      [outputs.map(([txid]) => txid), outputs.map(([, index]) => index)],
    );
    return rows.map(({ found, to, zat }) => (found ? { to, zat } : null));
  }

  /**
   * A block's transactions as `/v1/blocks/{heightOrHash}/transactions` lists them, or null when the block
   * has left the chain since. Read a page at a time, so what makes them whole is checked: as many as the
   * block has, each once, and each in this very block.
   */
  async mined(block: ChainBlock): Promise<V1TransactionListItem[] | null> {
    const items = new Map<string, V1TransactionListItem>();
    let before: string | undefined;
    do {
      const query = { limit: 100, ...(before === undefined ? {} : { before }) };
      const page = await this.#index.listBlockTransactions(block.height, query);
      for (const tx of page.items) items.set(tx.txid, toTransactionListItem(tx));
      before = page.nextCursor ?? undefined;
    } while (before !== undefined && items.size <= block.txCount);
    const listed = [...items.values()];
    if (listed.some((tx) => tx.blockHash !== block.hash)) return null;
    if (listed.length !== block.txCount) {
      throw new Error(
        `block ${block.height} has ${block.txCount} transactions, the index ${listed.length}`,
      );
    }
    return listed;
  }

  async swaps(from: number, writtenSince: number): Promise<SwapsRead> {
    const { rows } = await this.pool.query<TransferRow>(SWAPS_SQL, [
      from,
      writtenSince,
      SETTLEMENT_ASSETS,
    ]);
    if (rows.length > MAX_PENDING_ROWS) throw new Error("too many swaps in one read");
    const prefix = "venue:";
    const venues = await this.pool.query<{ key: string; lastSuccessAt: number }>(VENUES_SQL, [
      CROSSCHAIN_PROTOCOLS.map((protocol) => prefix + protocol),
    ]);
    return {
      swaps: rows.map((row) => toTransfer(rowToTransfer(row))),
      venues: venues.rows.map(({ key, lastSuccessAt }) => ({
        venue: key.slice(prefix.length),
        lastSuccessAt,
      })),
    };
  }
}
