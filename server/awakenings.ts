import type { Pool } from "pg";
import { COIN_AGE_BANDS, coinAgeBands } from "@/domain/coin-age";
import {
  WOKEN_BAND_KEYS,
  WOKEN_MIN_MONTHS,
  type WokenBandKey,
  type WokenSeries,
} from "@/domain/awakenings";
import { coinAgeState, loadCoinAgeDays, loadLatestCells } from "./coin-age";

/**
 * Coins waking up: transparent value spent at least a year after it was created, banded by how
 * old it was, read from `coin_age_matrix` (the coin-age tracker's table) with no state of its own.
 *
 * The banding is SQL here and `coinAgeBandIndex` on the page; `wokenBandSql` is built from
 * `COIN_AGE_BANDS` so the two cannot drift, and a real-Postgres test holds it to the function.
 */

/** A band's age edges in calendar months: older than `from`, at most `to` (null: no limit). */
function monthEdges(key: WokenBandKey): { from: number; to: number | null } {
  const i = COIN_AGE_BANDS.findIndex((b) => b.key === key);
  const within = (j: number) => {
    const w = COIN_AGE_BANDS[j]!.within;
    if (w === null) return null;
    if (!("months" in w)) throw new Error(`band ${COIN_AGE_BANDS[j]!.key} is not in months`);
    return w.months;
  };
  return { from: within(i - 1)!, to: within(i) };
}

/**
 * `CASE` naming the woken band of a coin created on `creation` and spent on `spend` (both SQL
 * date expressions), for coins at least `WOKEN_MIN_MONTHS` old. A coin's band holds it when it
 * was created on or before `spend` less the band's lower edge and after `spend` less its upper
 * edge: `coinAgeBandIndex` with `asOf` = the spend day. SQL's `date - interval 'N months'` lands
 * on the month's last day when the date does not exist, as `dayBefore` does.
 */
export function wokenBandSql(spend: string, creation: string): string {
  const arms = WOKEN_BAND_KEYS.map((key) => {
    const { to } = monthEdges(key);
    return to === null
      ? `ELSE '${key}'`
      : `WHEN ${creation} > (${spend} - interval '${to} months')::date THEN '${key}'`;
  });
  return `CASE ${arms.join(" ")} END`;
}

/** Whether a coin is old enough to count as woken. */
export const wokenSql = (spend: string, creation: string) =>
  `${creation} <= (${spend} - interval '${WOKEN_MIN_MONTHS} months')::date`;

if (monthEdges(WOKEN_BAND_KEYS[0]).from !== WOKEN_MIN_MONTHS) {
  throw new Error("the youngest woken band must start at WOKEN_MIN_MONTHS");
}

/** Woken value by spend day and band, over the whole matrix: one scan, 0.4 s on production. */
export const WOKEN_DAYS_SQL = `
  SELECT spend_day::text AS day, ${wokenBandSql("spend_day", "creation_day")} AS band,
         sum(value_zat)::bigint AS value_zat, sum(outputs)::bigint AS outputs
    FROM coin_age_matrix
   WHERE spend_day IS NOT NULL AND ${wokenSql("spend_day", "creation_day")}
   GROUP BY 1, 2`;

export async function loadWokenSeries(pool: Pick<Pool, "query">): Promise<WokenSeries> {
  const state = await coinAgeState(pool);
  if (state === null || state.appliedDay === null) {
    return { days: [], rows: [], applied: null, latest: null };
  }
  const [days, rows, latestCells] = await Promise.all([
    loadCoinAgeDays(pool),
    pool.query<{ day: string; band: WokenBandKey; value_zat: string; outputs: string }>(
      WOKEN_DAYS_SQL,
    ),
    loadLatestCells(pool, state.appliedDay),
  ]);
  return {
    days,
    rows: rows.rows.map((r) => ({
      day: r.day,
      band: r.band,
      valueZat: Number(r.value_zat),
      outputs: Number(r.outputs),
    })),
    applied: { height: state.appliedHeight, day: state.appliedDay },
    latest: coinAgeBands(latestCells, state.appliedDay),
  };
}
