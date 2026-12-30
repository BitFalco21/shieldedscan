import type { Pool } from "pg";
import type { Fees24h } from "@/domain";
import { DAY_SECONDS } from "@/domain/time";
import { safeZat } from "./safe-zat";

/**
 * Fees paid over the day ending at `nowSec`, with the coverage behind the figure: the one read
 * behind the site's card and `/v1/analytics/fees`.
 *
 * Coverage travels with the total: a block's fee total is NULL when any of its transactions has
 * an unresolved input, so a sum over the measurable blocks alone needs its denominator.
 * `blocksCovered < blocksTotal` tells a reader to say so.
 *
 * `SUM` skips NULLs and `COUNT(total_fee_zat)` counts exactly the rows it summed, so the two always
 * describe the same set. Null when the window holds no block, or not one measurable: unmeasured,
 * not zero fees. Null too for a sum no JSON number holds exactly.
 */
export async function loadFees24h(pool: Pool, nowSec: number): Promise<Fees24h | null> {
  const { rows } = await pool.query<{ zat: string | null; covered: string; total: string }>(
    `SELECT SUM(total_fee_zat)   AS zat,
            COUNT(total_fee_zat) AS covered,
            COUNT(*)             AS total
       FROM block
      WHERE timestamp > $1::bigint`,
    [nowSec - DAY_SECONDS],
  );
  const row = rows[0];
  if (row === undefined || row.zat === null) return null;
  const zat = safeZat(row.zat);
  if (zat === null) return null;
  return {
    zat,
    blocksCovered: Number(row.covered),
    blocksTotal: Number(row.total),
  };
}
