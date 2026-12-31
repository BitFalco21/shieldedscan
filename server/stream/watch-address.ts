import { zcashAddressNetwork } from "@/domain";
import { base58checkDecode } from "@/domain/encoding/base58check";
import { CHAIN_NETWORK } from "../chain-network";
import { pqLockOf } from "../pq-address";

/**
 * How this chain's transparent addresses start, and their version bytes (P2PKH, then P2SH); 20 bytes of
 * hash follow.
 */
const TRANSPARENT = {
  mainnet: {
    shape: /^t[13][1-9A-Za-z]{33}$/,
    versions: [
      [0x1c, 0xb8],
      [0x1c, 0xbd],
    ],
  },
  testnet: {
    shape: /^t[m2][1-9A-Za-z]{33}$/,
    versions: [
      [0x1d, 0x25],
      [0x1c, 0xba],
    ],
  },
}[CHAIN_NETWORK];

const UNIFIED_PREFIX = { mainnet: "tu1", testnet: "tutest1" }[CHAIN_NETWORK];

/** What can be watched, in words. */
export const WATCHABLE = {
  mainnet: "a transparent mainnet address (t1, t3) or a post-quantum one (tu1)",
  testnet: "a transparent testnet address (tm, t2) or a post-quantum one (tutest1)",
}[CHAIN_NETWORK];

/** The chain an address belongs to when it is not the one this stream reads. */
export function otherNetworkOf(address: string): "mainnet" | "testnet" | null {
  // By its prefix alone: a `tu` one is not worth a decode to refuse.
  const of = address.startsWith("tutest1")
    ? "testnet"
    : address.startsWith("tu1")
      ? "mainnet"
      : zcashAddressNetwork(address);
  return of === CHAIN_NETWORK ? null : of;
}

/** Decoding one takes most of a millisecond, some fifty times what a `t1` takes. */
export const isUnified = (address: string): boolean => address.startsWith(UNIFIED_PREFIX);

/**
 * What an address's movements are found by: the address itself, or a post-quantum one's lock. Null for
 * anything whose movements we could not see. The checksum counts: a mistyped address would be watched
 * for ever and never heard of.
 */
export function watchKeyOf(address: string): string | null {
  if (isUnified(address)) return needsDecoding(address) ? pqLockOf(address) : null;
  return isTransparent(address) ? address : null;
}

/** Well above the length of an address with every receiver a `tu` one can hold. */
const MAX_UNIFIED_LENGTH = 300;

/** Whether it could be a post-quantum address at all, so that a decode is worth its cost. */
export const needsDecoding = (address: string): boolean =>
  isUnified(address) &&
  address.length <= MAX_UNIFIED_LENGTH &&
  /^[02-9ac-hj-np-z]{40,}$/.test(address.slice(UNIFIED_PREFIX.length));

function isTransparent(address: string): boolean {
  if (!TRANSPARENT.shape.test(address)) return false;
  const payload = base58checkDecode(address);
  return (
    payload?.length === 22 &&
    TRANSPARENT.versions.some(([a, b]) => payload[0] === a && payload[1] === b)
  );
}
