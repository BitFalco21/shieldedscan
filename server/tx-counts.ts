import type { Pool } from "pg";
import { DAY_SECONDS } from "@/domain/time";

/**
 * All-time transaction counts by privacy kind, and by direction inside `mixed`: the one read
 * behind the site's totals and `/v1/analytics/records`.
 *
 * The directions are a second table, not a second key on the first, and are left out of `all`: a
 * shielding transaction is one `mixed` transaction, already counted.
 */
const COUNTS = `
  (SELECT json_object_agg(kind, txs ORDER BY kind) FROM chain_tx_kind_count) AS kinds,
  (SELECT json_object_agg(direction, txs ORDER BY direction)
     FROM chain_tx_mixed_direction_count) AS directions`;

type Counts = Record<string, number>;

interface CountsRow {
  /** Null while the table holds no row. */
  kinds: Counts | null;
  directions: Counts | null;
}

const sum = (counts: Counts): number => Object.values(counts).reduce((s, n) => s + n, 0);

/** Kinds, then directions, then `all`: the site's payload, in the order it is served. */
export async function loadTxCounts(pool: Pool): Promise<Counts> {
  const { rows } = await pool.query<CountsRow>(`SELECT ${COUNTS}`);
  const kinds = rows[0]?.kinds ?? {};
  return { ...kinds, ...rows[0]?.directions, all: sum(kinds) };
}

export interface TxCountsThrough {
  /** The last block counted. */
  height: number;
  kinds: { transparent: number; mixed: number; shielded: number; coinbase: number };
  /** Null when the directions do not add up to `mixed`: some are not worked out yet. */
  directions: { shielding: number; unshielding: number; indeterminate: number } | null;
}

/**
 * The same counts with the height they reach, or null while they cannot be stated as all-time.
 *
 * One statement, so the counts and the height come from one snapshot of tables that one pass
 * writes together. The tip would be wrong: the pass runs behind it. Withheld when
 *  - the tables do not hold every block from height 0 (a first fill, or a hole);
 *  - the coinbase count is not one per block: where these are views, each is refreshed on its own,
 *    so the kinds and the height can come from different moments;
 *  - a rebuild has started and not finished;
 *  - a day before the newest two is waiting to be recomputed, which only a repair of old blocks
 *    causes. New blocks and ordinary reorgs mark the newest days, and are simply not counted yet.
 */
export async function loadTxCountsThrough(pool: Pool): Promise<TxCountsThrough | null> {
  const { rows } = await pool.query<
    CountsRow & { height: number | null; blocks: string | null; repairing: boolean }
  >(
    `SELECT ${COUNTS},
            (SELECT max(top_height) FROM chain_day_rollup) AS height,
            (SELECT SUM(blocks) FROM chain_day_network) AS blocks,
            EXISTS (SELECT 1 FROM chain_rollup_fill WHERE completed_at IS NULL)
              OR EXISTS (SELECT 1 FROM chain_rollup_dirty
                          WHERE ts_lo < (SELECT max(ts) FROM chain_day_rollup) - $1::bigint)
              AS repairing`,
    [DAY_SECONDS],
  );
  const row = rows[0];
  if (row === undefined || row.kinds === null || row.height === null || row.repairing) return null;
  if (Number(row.blocks) !== row.height + 1) return null;
  const { transparent = 0, mixed = 0, shielded = 0, coinbase = 0, ...other } = row.kinds;
  if (coinbase !== row.height + 1) return null;
  // A kind this does not know would leave the total short of the chain.
  if (Object.keys(other).length > 0) return null;
  const { shielding = 0, unshielding = 0, indeterminate = 0 } = row.directions ?? {};
  return {
    height: row.height,
    kinds: { transparent, mixed, shielded, coinbase },
    directions:
      shielding + unshielding + indeterminate === mixed
        ? { shielding, unshielding, indeterminate }
        : null,
  };
}
