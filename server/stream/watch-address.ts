import { base58checkDecode } from "@/domain/encoding/base58check";
import { pqLockOf } from "../pq-address";

/** Version bytes of a mainnet `t1…` (P2PKH) and `t3…` (P2SH) address; 20 bytes of hash follow. */
const MAINNET_VERSIONS = [
  [0x1c, 0xb8],
  [0x1c, 0xbd],
] as const;

/** Decoding one takes most of a millisecond, some fifty times what a `t1` takes. */
export const isUnified = (address: string): boolean => address.startsWith("tu1");

/**
 * What an address's movements are found by: the address itself, or a post-quantum one's lock. Null for
 * anything whose movements we could not see. The checksum counts: a mistyped address would be watched
 * for ever and never heard of.
 */
export function watchKeyOf(address: string): string | null {
  return isUnified(address) ? unifiedKey(address) : isMainnetTransparent(address) ? address : null;
}

/** Well above the length of an address with every receiver a `tu1` can hold. */
const MAX_UNIFIED_LENGTH = 300;

const unifiedKey = (address: string): string | null =>
  address.length <= MAX_UNIFIED_LENGTH && /^[a-z0-9]+$/.test(address) ? pqLockOf(address) : null;

function isMainnetTransparent(address: string): boolean {
  if (!/^t[13][1-9A-Za-z]{33}$/.test(address)) return false;
  const payload = base58checkDecode(address);
  return (
    payload?.length === 22 &&
    MAINNET_VERSIONS.some(([a, b]) => payload[0] === a && payload[1] === b)
  );
}
