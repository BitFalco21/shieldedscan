import { compactSizeBytes } from "./zip317";
import type { UpgradeNetwork } from "./network-upgrade";

/**
 * A transaction's serialised size outside its transparent inputs and outputs, from what the index
 * stores: the version, the era it was mined in, and the bundle counts. Every shielded description
 * is fixed-length for its version and a Halo 2 proof is exactly `2720 + 2272·n` bytes, so these
 * bytes are a function of the counts alone; what is left of `size_bytes` is the transparent
 * inputs' and outputs' own bytes (`zip317FromIndex`).
 *
 * The layouts are the protocol specification's §7.1, each checked against node bytes on captured
 * transactions of every version and era (`__fixtures__/tx-layout.json`). A layout nobody checked
 * is never assumed: an unknown version, a bundle a version cannot carry, or a height at or past an
 * upgrade newer than the last one checked answers null, and the transaction is unmeasured.
 */

export interface TxBundleShape {
  version: number;
  /**
   * Whether the overwintered layouts (v3 onward) apply. Before Overwinter a transaction numbered
   * 3 or 4 is still laid out as v2, so this comes from the era it was mined in, never from the
   * version (`txLayoutEra`).
   */
  overwintered: boolean;
  sproutJoinSplits: number;
  saplingSpends: number;
  saplingOutputs: number;
  orchardActions: number;
  ironwoodActions: number;
}

/** Activation heights the layouts change at, per network, as the node reports them. */
export const TX_LAYOUT_HEIGHTS: Readonly<
  Record<UpgradeNetwork, { overwinter: number; sapling: number }>
> = {
  mainnet: { overwinter: 347_500, sapling: 419_200 },
  testnet: { overwinter: 207_500, sapling: 280_000 },
};

/**
 * The newest network upgrade whose transaction layouts were checked against node bytes. A block at
 * or past the next upgrade's activation is unmodelled until that upgrade is checked and this moves
 * on: an upgrade may add a field, and a layout off by a few bytes would pass as exact on most
 * transactions (a 4-byte error rarely crosses a 150- or 34-byte boundary).
 */
export const TX_LAYOUT_VERIFIED_THROUGH = {
  upgrade: "NU7",
  activationHeight: { mainnet: 3_543_405, testnet: 4_465_026 } as Record<UpgradeNetwork, number>,
  verifiedOn: "2026-12-09",
} as const;

/** Whether the overwintered layouts apply at `height`: consensus requires the flag from Overwinter on, and forbids it before. */
export function overwinteredAt(network: UpgradeNetwork, height: number): boolean {
  return height >= TX_LAYOUT_HEIGHTS[network].overwinter;
}

const SPROUT_BCTV14_JOINSPLIT = 1802; // proof 296
const SPROUT_GROTH16_JOINSPLIT = 1698; // proof 192
const JOINSPLIT_PUBKEY_AND_SIG = 32 + 64;
const SAPLING_V4_SPEND = 384;
const SAPLING_V4_OUTPUT = 948;
const SAPLING_V5_SPEND = 96; // cv, nullifier, rk; proof and signature are separate arrays
const SAPLING_V5_OUTPUT = 756; // cv, cmu, epk, ciphertexts; the proof is separate
const BINDING_SIG = 64;

/** An Orchard-layout bundle (Orchard, and Ironwood, whose Actions share its structure). */
function orchardLayoutBytes(actions: number): number {
  if (actions === 0) return compactSizeBytes(0);
  const proof = 2720 + 2272 * actions;
  // actions (820 each), flags 1 + value balance 8 + anchor 32, the proof, one spend-auth
  // signature per action, the binding signature.
  return (
    compactSizeBytes(actions) +
    820 * actions +
    41 +
    compactSizeBytes(proof) +
    proof +
    64 * actions +
    BINDING_SIG
  );
}

function sproutBytes(joinSplits: number, perJoinSplit: number): number {
  return (
    compactSizeBytes(joinSplits) +
    perJoinSplit * joinSplits +
    (joinSplits > 0 ? JOINSPLIT_PUBKEY_AND_SIG : 0)
  );
}

/**
 * Bytes outside the transparent inputs and outputs and their two count prefixes. Null for a
 * layout not modelled: an unknown version, or a bundle the version's layout cannot carry (the
 * counts then disagree with the version, and nothing about the size is trustworthy).
 */
export function nonTransparentBytes(s: TxBundleShape): number | null {
  const js = s.sproutJoinSplits;
  const ss = s.saplingSpends;
  const so = s.saplingOutputs;
  const oa = s.orchardActions;
  const ia = s.ironwoodActions;
  if ([js, ss, so, oa, ia].some((n) => !Number.isInteger(n) || n < 0)) return null;

  if (!s.overwintered) {
    if (ss + so + oa + ia > 0) return null;
    // Version, lock time.
    if (s.version === 1) return js === 0 ? 8 : null;
    // Version 2 and anything numbered higher before Overwinter: the v2 layout.
    if (s.version >= 2) return 8 + sproutBytes(js, SPROUT_BCTV14_JOINSPLIT);
    return null;
  }

  switch (s.version) {
    case 3:
      // Header, version group, lock time, expiry.
      if (ss + so + oa + ia > 0) return null;
      return 16 + sproutBytes(js, SPROUT_BCTV14_JOINSPLIT);
    case 4:
      if (oa + ia > 0) return null;
      // Header, version group, lock time, expiry, Sapling value balance.
      return (
        24 +
        compactSizeBytes(ss) +
        SAPLING_V4_SPEND * ss +
        compactSizeBytes(so) +
        SAPLING_V4_OUTPUT * so +
        sproutBytes(js, SPROUT_GROTH16_JOINSPLIT) +
        (ss + so > 0 ? BINDING_SIG : 0)
      );
    case 5:
    case 6: {
      if (js > 0) return null;
      if (s.version === 5 && ia > 0) return null;
      const sapling =
        compactSizeBytes(ss) +
        SAPLING_V5_SPEND * ss +
        compactSizeBytes(so) +
        SAPLING_V5_OUTPUT * so +
        // value balance and binding signature, the shared anchor, proofs and spend signatures
        (ss + so > 0 ? 8 + BINDING_SIG : 0) +
        (ss > 0 ? 32 : 0) +
        (192 + 64) * ss +
        192 * so;
      // Header, version group, consensus branch id, lock time, expiry.
      const fixed = 20 + sapling + orchardLayoutBytes(oa);
      return s.version === 6 ? fixed + orchardLayoutBytes(ia) : fixed;
    }
    default:
      return null;
  }
}

/** Why a transaction's layout is not modelled, or null when it is. */
export type TxLayoutGap = "unmodelled-version" | "unverified-upgrade";

/**
 * Whether the layouts here may be trusted at `height`. `nextUpgradeHeight` is the activation of
 * the first upgrade after `TX_LAYOUT_VERIFIED_THROUGH` that the node lists, or null when it lists
 * none: past it, every transaction is unmeasured until its layouts are checked.
 */
export function layoutVerifiedAt(height: number, nextUpgradeHeight: number | null): boolean {
  return nextUpgradeHeight === null || height < nextUpgradeHeight;
}

/**
 * From the node's `getblockchaininfo.upgrades`, the first activation height after the last
 * upgrade whose layouts were checked; null when the node lists none.
 */
export function firstUnverifiedUpgradeHeight(
  network: UpgradeNetwork,
  upgrades: ReadonlyArray<{ activationHeight: number }>,
): number | null {
  const verified = TX_LAYOUT_VERIFIED_THROUGH.activationHeight[network];
  const later = upgrades.map((u) => u.activationHeight).filter((h) => h > verified);
  return later.length === 0 ? null : Math.min(...later);
}
