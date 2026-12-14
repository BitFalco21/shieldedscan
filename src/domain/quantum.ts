import { allPoolsSupply, nsmBalanceZat } from "./all-pools";
import { unspendablePools } from "./consensus";
import type { SupplyDayPoint } from "./chart-series";
import type { UpgradeNetwork } from "./network-upgrade";
import type { SupplyBreakdown } from "./pool";
import { ZATS_PER_ZEC } from "./transaction";

/**
 * Largest-remainder rounding: whole numbers proportional to `weights` that add up to `target`
 * exactly.
 *
 * Each part is the floor of its exact quota `weight × target / Σ weights`, and the units the floors
 * leave over go one each to the largest remainders. Rounding each part on its own can make three
 * displayed parts miss their displayed total by one, which reads as an error on a page whose point
 * is that the parts are the whole. Ties go to the larger weight, then to the earlier part, so the
 * answer never depends on sort stability.
 *
 * BigInt, because a zatoshi weight times a target overflows a double's exact integers.
 */
export function apportion(weights: readonly number[], target: number): number[] {
  if (!Number.isInteger(target) || target < 0)
    throw new RangeError("target must be a whole number");
  if (weights.some((w) => !Number.isInteger(w) || w < 0)) {
    throw new RangeError("weights must be whole and non-negative");
  }
  const total = weights.reduce((sum, w) => sum + BigInt(w), 0n);
  if (total === 0n) return weights.map(() => 0);
  const t = BigInt(target);
  const parts = weights.map((w, index) => {
    const scaled = BigInt(w) * t;
    return { index, weight: w, floor: scaled / total, remainder: scaled % total };
  });
  let left = t - parts.reduce((sum, p) => sum + p.floor, 0n);
  const order = [...parts].sort((a, b) =>
    a.remainder === b.remainder
      ? b.weight - a.weight || a.index - b.index
      : a.remainder > b.remainder
        ? -1
        : 1,
  );
  const out = parts.map((p) => p.floor);
  for (const p of order) {
    if (left === 0n) break;
    out[p.index]! += 1n;
    left -= 1n;
  }
  return out.map(Number);
}

/** One slice of circulating supply on the quantum page's bar. */
export interface QuantumPart {
  id: "ironwood" | "orchard-sapling" | "sprout" | "transparent";
  zat: number;
  /** Whole ZEC, apportioned so the parts add up to `QuantumSupply.circulatingWholeZec`. */
  wholeZec: number;
  /** Tenths of a percent of circulating supply, apportioned so the parts add up to 1000. */
  tenths: number;
}

/**
 * Circulating supply split by what a quantum future means for it, from ONE supply read.
 *
 * The parts partition circulating supply exactly as `circulatingZat` defines it: Ironwood, Orchard
 * with Sapling, transparent, and Sprout only while Sprout is still spendable at the read height
 * (before NU7). What circulating leaves out is carried beside it so the page can name it.
 */
export interface QuantumSupply {
  /** The block every figure here was read at. */
  height: number;
  circulatingZat: number;
  circulatingWholeZec: number;
  parts: QuantumPart[];
  ironwoodZat: number;
  orchardZat: number;
  saplingZat: number;
  sproutZat: number;
  /** Whether Sprout can still be spent at `height`. False from NU7 (ZIP 2003). */
  sproutSpendable: boolean;
  /** Orchard and Sapling in whole ZEC, apportioned to add up to the bar's Orchard + Sapling part. */
  orchardWholeZec: number;
  saplingWholeZec: number;
  /** Ironwood ÷ (Ironwood + Orchard + Sapling), in percent. */
  ironwoodShareOfIosPct: number | null;
  lockboxZat: number;
  /**
   * The FDLDF lockbox (NU8, ZIP 1018), left out of circulating like the NU6 lockbox. Undefined
   * before NU8, where the pool does not exist; null from NU8 when it could not be read.
   */
  fdldfZat?: number | null;
  /** The NSM balance; null when the node does not report it after NU7 (unknown, never zero). */
  nsmZat: number | null;
}

/**
 * The quantum page's supply figures, or null when any pool it needs could not be read: a bar with
 * a missing part would still look like a whole.
 */
export function quantumSupply(s: SupplyBreakdown, network: UpgradeNetwork): QuantumSupply | null {
  const all = allPoolsSupply(s, network);
  const zat = (id: string): number | null => all.parts.find((p) => p.id === id)?.zat ?? null;
  const [transparent, ironwood, orchard, sapling, sprout, lockbox] = [
    "transparent",
    "ironwood",
    "orchard",
    "sapling",
    "sprout",
    "lockbox",
  ].map(zat);
  const circulating = all.circulatingZat;
  if (
    transparent == null ||
    ironwood == null ||
    orchard == null ||
    sapling == null ||
    sprout == null ||
    lockbox == null ||
    circulating === null ||
    circulating <= 0
  ) {
    return null;
  }
  // `apportion` refuses a negative or fractional weight; a balance like that is a broken read,
  // and the page says the figure is unavailable rather than failing to render.
  const balances = [transparent, ironwood, orchard, sapling, sprout, lockbox];
  if (!balances.every((z) => Number.isSafeInteger(z) && z >= 0)) return null;

  const sproutSpendable = !unspendablePools(network, s.height).includes("sprout");
  const raw: Pick<QuantumPart, "id" | "zat">[] = [
    { id: "ironwood", zat: ironwood },
    { id: "orchard-sapling", zat: orchard + sapling },
    ...(sproutSpendable ? [{ id: "sprout" as const, zat: sprout }] : []),
    { id: "transparent", zat: transparent },
  ];
  // The partition must be exact, or the page would draw a whole that is not circulating supply.
  if (raw.reduce((sum, p) => sum + p.zat, 0) !== circulating) return null;

  const circulatingWholeZec = Math.round(circulating / ZATS_PER_ZEC);
  const whole = apportion(
    raw.map((p) => p.zat),
    circulatingWholeZec,
  );
  const tenths = apportion(
    raw.map((p) => p.zat),
    1000,
  );
  const parts = raw.map((p, i) => ({ ...p, wholeZec: whole[i]!, tenths: tenths[i]! }));
  const os = parts.find((p) => p.id === "orchard-sapling")!;
  const [orchardWholeZec, saplingWholeZec] = apportion([orchard, sapling], os.wholeZec) as [
    number,
    number,
  ];
  const ios = ironwood + orchard + sapling;

  return {
    height: s.height,
    circulatingZat: circulating,
    circulatingWholeZec,
    parts,
    ironwoodZat: ironwood,
    orchardZat: orchard,
    saplingZat: sapling,
    sproutZat: sprout,
    sproutSpendable,
    orchardWholeZec,
    saplingWholeZec,
    ironwoodShareOfIosPct: ios > 0 ? (ironwood / ios) * 100 : null,
    lockboxZat: lockbox,
    ...(unspendablePools(network, s.height).includes("fdldf") ? { fdldfZat: zat("fdldf") } : {}),
    nsmZat: nsmBalanceZat(s, network),
  };
}

/** One daily close of Ironwood's share of Ironwood + Orchard + Sapling. */
export interface IronwoodSharePoint {
  /** Unix seconds at the start of the UTC day the close belongs to. */
  timestamp: number;
  /** Null where a term was not read at that close: a gap, never a dip. */
  pct: number | null;
}

/**
 * NU6.3, which opened the Ironwood pool on mainnet: its height, and the UTC day of that block (from
 * this explorer's node). The chart starts at that day's close.
 */
export const IRONWOOD_ACTIVATION = { height: 3_428_143, day: "2026-07-28" } as const;

/**
 * Ironwood ÷ (Ironwood + Orchard + Sapling) at each complete UTC day's close, from `fromDay`'s close
 * (NU6.3's day on mainnet).
 *
 * A close on or after `nowSeconds`' UTC day is dropped: today's row is a close not yet made.
 */
export function ironwoodShareSeries(
  days: readonly SupplyDayPoint[],
  nowSeconds: number,
  fromDay: string = IRONWOOD_ACTIVATION.day,
): IronwoodSharePoint[] {
  const today = Math.floor(nowSeconds / 86_400) * 86_400;
  const from = Date.parse(`${fromDay}T00:00:00Z`) / 1000;
  return [...days]
    .filter((d) => d.timestamp >= from && d.timestamp < today)
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((d) => {
      if (d.ironwoodZat === null || d.orchardZat === null || d.saplingZat === null) {
        return { timestamp: d.timestamp, pct: null };
      }
      const ios = d.ironwoodZat + d.orchardZat + d.saplingZat;
      return { timestamp: d.timestamp, pct: ios > 0 ? (d.ironwoodZat / ios) * 100 : null };
    });
}
