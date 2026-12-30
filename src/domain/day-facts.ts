/**
 * What `/v1/analytics/largest`, `/output-types` and `/tx-versions` count, named once: the tables,
 * the public API and the agent read the same lists.
 */

/** What a transaction is ranked by, each a public amount. */
export const LARGEST_MEASURES = ["transparent", "shielding", "unshielding", "migration"] as const;
export type LargestMeasure = (typeof LARGEST_MEASURES)[number];

/** The most transactions one ranking lists. */
export const LARGEST_MAX = 25;

const ZEC = 100_000_000;

/** The amounts counted against, in zatoshi: 0.01 to 5,000,000 ZEC in steps of 1, 2 and 5. */
export const VALUE_EDGES_ZAT: readonly number[] = Array.from(
  { length: 9 },
  (_, i) => i - 2,
).flatMap((power) => [1, 2, 5].map((step) => Math.round(step * 10 ** (power + 2)) * (ZEC / 100)));

/** Transparent output types by the node's own names; any other is counted under `other`. */
export const OUTPUT_TYPES = [
  "pubkeyhash",
  "scripthash",
  "pubkey",
  "multisig",
  "nulldata",
  "pq-bonsai",
  "other",
] as const;
export type OutputType = (typeof OUTPUT_TYPES)[number];
