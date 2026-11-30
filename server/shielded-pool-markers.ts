import { createHash } from "node:crypto";
import { MINING_POOL_LABELS, SHIELDED_POOL_MARKERS } from "@/domain";

/**
 * The SQL twin of `shieldedCoinbasePoolOf` (`src/domain/mining-pools.ts`): which reviewed pool a
 * shielded coinbase names by its own marker. The registry goes in as four array parameters, never
 * as SQL text, so a marker is data whatever characters it holds.
 *
 * `server/__tests__/shielded-pool-markers-db.test.ts` runs both over the same blocks.
 */

/** The marker registry as the four array parameters `shieldedPoolSql` reads, in order. */
export function markerParams(): [string[], string[], number[], (number | null)[]] {
  return [
    SHIELDED_POOL_MARKERS.map((m) => m.marker),
    SHIELDED_POOL_MARKERS.map((m) => m.miningPool),
    SHIELDED_POOL_MARKERS.map((m) => m.fromHeight),
    SHIELDED_POOL_MARKERS.map((m) => m.toHeight),
  ];
}

/**
 * The pool id a block names, or NULL: `kind`, `tag` and `height` are the block's column
 * expressions, `first` the number of the first of `markerParams`' four parameters. A tag holding
 * two pools' markers names nobody; only a shielded coinbase is ever named.
 */
export function shieldedPoolSql(
  block: { kind: string; tag: string; height: string },
  first: number,
): string {
  const [m, p, lo, hi] = [first, first + 1, first + 2, first + 3];
  return `(CASE WHEN ${block.kind} = 'shielded' THEN (
    SELECT CASE WHEN count(DISTINCT mk.pool) = 1 THEN min(mk.pool) END
      FROM unnest($${m}::text[], $${p}::text[], $${lo}::int[], $${hi}::int[]) AS mk(marker, pool, lo, hi)
     WHERE ${block.height} >= mk.lo AND (mk.hi IS NULL OR ${block.height} <= mk.hi)
       AND strpos(${block.tag}, mk.marker) > 0) END)`;
}

const fingerprint = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

/**
 * The marker registry's fingerprint, stamped on every mining day: a day computed under another
 * registry is recomputed, so adding or bounding a marker reaches history by itself. Evidence is
 * left out: rewording it changes no figure.
 */
export const MARKER_SET = fingerprint(
  SHIELDED_POOL_MARKERS.map((m) => [m.miningPool, m.marker, m.fromHeight, m.toHeight]),
);

/**
 * Every label a block-arrival day is grouped by: the payout addresses and the markers. A day
 * stamped with another set is recomputed.
 */
export const ARRIVAL_LABEL_SET = fingerprint([
  Object.keys(MINING_POOL_LABELS)
    .sort()
    .map((a) => [a, MINING_POOL_LABELS[a]!.miningPool]),
  MARKER_SET,
]);
