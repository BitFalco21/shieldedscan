import type { Pool } from "pg";
import { parseTransaction } from "@/data/chain/parse";
import type { RpcTransaction } from "@/data/chain/rpc-types";

/**
 * The transparent side of each pending transaction, in `mempool_transparent`: which outputs it spends
 * and what it pays to whom. Written by the recorder from the body it reads for the kind, read by the
 * live stream to tell a watched address of a payment before it is mined.
 */

/** The output an input spends. */
export type SpentOutput = [txid: string, index: number];
/** What an output pays: to an address, a post-quantum lock, or (null) nobody a single name stands for. */
export type PaidOutput = [index: number, to: string | null, valueZat: number];

export interface TransparentSide {
  spends: SpentOutput[];
  pays: PaidOutput[];
}

/** How long a transaction's row outlives its place in the mempool, for one that spends its outputs. */
export const KEEP_AFTER_GONE_SEC = 60 * 60;
/** And how many blocks past the tip it left at our index must be. */
const KEEP_BLOCKS_PAST = 5;

/** Both sides as the index would store them; null when the body cannot be read, never a part. */
export function transparentSideOf(body: RpcTransaction): TransparentSide | null {
  try {
    const { isCoinbase, inputRefs, outputs } = parseTransaction(body, 0, 0);
    if (isCoinbase) return null;
    return {
      spends: inputRefs.map(({ prevTxid, prevVout }) => [prevTxid, prevVout]),
      pays: outputs.map(({ ordinal, address, pqLock, valueZat }) => [
        ordinal,
        address ?? pqLock,
        valueZat,
      ]),
    };
  } catch {
    return null;
  }
}

/** A body never changes for its txid, so a row already there is right. */
export async function storeSides(
  pool: Pick<Pool, "query">,
  rows: readonly { txid: string; side: TransparentSide }[],
): Promise<void> {
  await pool.query(
    `INSERT INTO mempool_transparent (txid, spends, pays)
     SELECT u.txid, u.spends::jsonb, u.pays::jsonb
       FROM unnest($1::text[], $2::text[], $3::text[]) AS u(txid, spends, pays)
     ON CONFLICT (txid) DO NOTHING`,
    [
      rows.map((r) => r.txid),
      rows.map((r) => JSON.stringify(r.side.spends)),
      rows.map((r) => JSON.stringify(r.side.pays)),
    ],
  );
}

/** Held transactions with no row, oldest first: a full queue, a failed body or a lost write left them. */
export async function heldWithoutSide(pool: Pick<Pool, "query">, limit: number): Promise<string[]> {
  const { rows } = await pool.query<{ txid: string }>(
    `SELECT m.txid FROM mempool_tx m
      WHERE m.gone_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM mempool_transparent t WHERE t.txid = m.txid)
      ORDER BY m.first_polled_at LIMIT $1`,
    [limit],
  );
  return rows.map((r) => r.txid);
}

/**
 * Drops the rows of transactions that left before `goneBefore`, once our index is some blocks past the
 * tip they left at: until the stream has told of those blocks, the row is all that says what a mined
 * one did. One probe a row: `mempool_tx` keeps every transaction there ever was.
 */
export async function pruneSides(pool: Pick<Pool, "query">, goneBefore: number): Promise<void> {
  await pool.query(
    `DELETE FROM mempool_transparent t
      WHERE coalesce((
        SELECT m.gone_at IS NOT NULL AND m.gone_at < $1
               AND coalesce(m.gone_tip_height + $2 <= (SELECT max(height) FROM block), true)
          FROM mempool_tx m WHERE m.txid = t.txid), true)`,
    [goneBefore, KEEP_BLOCKS_PAST],
  );
}
