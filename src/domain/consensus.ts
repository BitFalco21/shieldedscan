import { NU7, NU8, type UpgradeNetwork } from "./network-upgrade";
import type { ValuePoolName } from "./pool";
import { requireActivationHeight } from "./upgrade-activations";

/**
 * Consensus facts that change with height: the block target spacing and whether NU7's and NU8's
 * rules apply. Kept in one place so a spacing figure is never hardcoded elsewhere (NU7 took testnet
 * to 25-second blocks on 2026-10-04).
 *
 * Every function takes the network and the height in question, never "now": a block mined
 * under the 75-second rules keeps them after NU7. Heights come from `network-upgrade.ts`; an
 * upgrade with no height on a network leaves that network's answers unchanged.
 */

/** Blossom (150 s → 75 s), per network, from the activation table. */
const BLOSSOM_ACTIVATION: Record<UpgradeNetwork, number> = {
  mainnet: requireActivationHeight("blossom", "mainnet"),
  testnet: requireActivationHeight("blossom", "testnet"),
};

/** Whether NU7's consensus rules apply at `height` on `network`. False while the height is unset. */
export function nu7ActiveAt(network: UpgradeNetwork, height: number): boolean {
  const activation = NU7.activationHeight[network];
  return activation !== null && height >= activation;
}

/** NU8's activation height on `network`, or null while it has none. */
export function nu8Height(network: UpgradeNetwork): number | null {
  return NU8.activationHeight[network];
}

/**
 * Whether NU8's consensus rules apply at `height` on `network`. False while the height is unset,
 * so every NU8 read (the FDLDF pool, ZIP 233 removals, v7-only columns) is gated here rather than
 * by a per-file check.
 */
export function nu8ActiveAt(network: UpgradeNetwork, height: number): boolean {
  const activation = nu8Height(network);
  return activation !== null && height >= activation;
}

/**
 * When a ZIP 1018 stream can pay into the FDLDF lockbox, per network: a height range, `"none"`
 * when no stream outlives NU8 (Testnet: its ZCG stream ended before NU8, so `getblocksubsidy`
 * lists no stream from 4,726,000, read 2026-12-11), or `"unknown"` until the range is read.
 * Mainnet: `FS_FDLDF_H3` pays 8% of each block subsidy from NU8 to the third halving, exclusive
 * (ZIP 1018); our node's `getblocksubsidy` lists that lockbox stream at 3,685,000 and not at
 * 3,684,999, read 2026-12-14.
 */
const FDLDF_STREAM: Record<UpgradeNetwork, { from: number; to: number } | "none" | "unknown"> = {
  mainnet: { from: 3_685_000, to: 6_132_390 },
  testnet: "none",
};

/** The heights a ZIP 1018 stream pays the FDLDF lockbox over on `network` ([from, to)), or null. */
export function fdldfStreamRange(network: UpgradeNetwork): { from: number; to: number } | null {
  const stream = FDLDF_STREAM[network];
  return typeof stream === "string" ? null : stream;
}

/**
 * Whether the FDLDF lockbox is zero by consensus at `height`: always before NU8 (it does not
 * exist), and from NU8 outside any ZIP 1018 stream window. Nothing ever moves value out of it, so
 * once a stream has paid in this answers false for every later height. The node reports the pool
 * `monitored: false` while it is empty, so this rule, not the flag, decides whether an absent
 * balance may be read as zero.
 */
export function fdldfZeroByConsensusAt(network: UpgradeNetwork, height: number): boolean {
  if (!nu8ActiveAt(network, height)) return true;
  const stream = FDLDF_STREAM[network];
  if (stream === "none") return true;
  if (stream === "unknown") return false;
  return height < stream.from;
}

/**
 * The FDLDF balance at `height` when the node did not state one: zero where consensus says so,
 * otherwise null (unknown).
 */
export function fdldfFallbackZat(network: UpgradeNetwork, height: number): number | null {
  return fdldfZeroByConsensusAt(network, height) ? 0 : null;
}

/**
 * The ZIP 235 share of a block's fees that goes to the NSM: nothing before NU7, `floor(6 × fees /
 * 10)` from NU7. Exact at every height, NU8 included: a ZIP 233 removal is not part of the fee.
 */
export function nsmFeeShareZat(
  network: UpgradeNetwork,
  height: number,
  blockFeesZat: number,
): number {
  return blockFeesZat - minerFeeShareZat(network, height, blockFeesZat);
}

/**
 * Everything a block moved into the NSM, computed from its fees alone: the fee share until NU8,
 * and null from NU8, where ZIP 233 lets a transaction remove value into the NSM as well, so the
 * fee share is no longer the whole inflow. Every "60% of fees is the NSM's intake" computation
 * uses this, or gates on `nu8ActiveAt` where the share is summed in SQL, so none of them can state
 * a short intake after NU8. The fee share itself stays exact (`nsmFeeShareZat`).
 */
export function nsmInflowFromFeesZat(
  network: UpgradeNetwork,
  height: number,
  blockFeesZat: number,
): number | null {
  if (nu8ActiveAt(network, height)) return null;
  return nsmFeeShareZat(network, height, blockFeesZat);
}

/** The block target spacing in seconds at `height`: 150 before Blossom, 75 after, 25 from NU7 (ZIP 218). */
export function targetSpacingSeconds(network: UpgradeNetwork, height: number): 150 | 75 | 25 {
  if (nu7ActiveAt(network, height)) return 25;
  return height >= BLOSSOM_ACTIVATION[network] ? 75 : 150;
}

/** Plain-language description of where a fee at `height` goes; one sentence for every page. */
export function feeDestinationSentence(network: UpgradeNetwork, height: number): string {
  return nu7ActiveAt(network, height)
    ? "Since NU7, 40% of it goes to the miner and 60% is removed from circulation, to be reissued in later block rewards (ZIP 235)."
    : "All of it goes to the miner, and nothing is burned.";
}

/**
 * The miner's share of a block's fees, in zatoshi. From NU7, ZIP 235 removes `floor(6 × fees / 10)`
 * of the block's total into the NSM balance and leaves the rest to the miner (rounded in the
 * miner's favour, on the block total, never per transaction); before NU7 the miner takes all of it.
 */
export function minerFeeShareZat(
  network: UpgradeNetwork,
  height: number,
  blockFeesZat: number,
): number {
  if (!nu7ActiveAt(network, height)) return blockFeesZat;
  return blockFeesZat - Math.floor((blockFeesZat * 6) / 10);
}

/**
 * Value pools no transaction can spend from at `height`: the NU6 lockbox always, Sprout from NU7,
 * whose ZIP 2003 disallows the only transaction versions that can carry a JoinSplit, and the FDLDF
 * lockbox from NU8 (ZIP 1018: issued, locked, nothing moves value out). Mined but not circulating,
 * so every circulating-supply figure leaves them out. FDLDF is named only from NU8: before it the
 * pool does not exist, and an exclusion list naming it would describe a pool nobody can see.
 */
export function unspendablePools(network: UpgradeNetwork, height: number): ValuePoolName[] {
  const pools: ValuePoolName[] = ["lockbox"];
  if (nu8ActiveAt(network, height)) pools.push("fdldf");
  if (nu7ActiveAt(network, height)) pools.push("sprout");
  return pools;
}
