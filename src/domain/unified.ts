import { bytesToHex } from "./encoding/hex";
import { base58checkEncode } from "./encoding/base58check";
import { bech32Decode, bech32Encode, convertBits } from "./encoding/bech32";
import {
  F4JUMBLE_MAX_LENGTH,
  F4JUMBLE_MIN_LENGTH,
  f4jumble,
  f4jumbleInverse,
} from "./encoding/f4jumble";

/**
 * Unified address (ZIP 316, revisions 0 and 2) receiver decoding.
 *
 * This is decoding, not decryption: a `u1…` string is a Bech32m + F4Jumble encoding of its
 * receivers' TLV, invertible by anyone with no key and no chain data. It reveals which
 * receivers the address publishes and nothing about balances, history, or which receiver a
 * payment used.
 *
 * Every official vector from zcash-hackworks/zcash-test-vectors must pass, and every decode
 * must round-trip: the parsed items re-encoded through F4Jumble + Bech32m must reproduce the
 * input byte for byte, or the decoder returns null rather than a possibly wrong answer.
 *
 * Revision 2 (draft) adds the `zu` (shielded-only) and `tu` (transparent-enabled) prefixes and
 * MUST-understand metadata (0xE0–0xFC). Of those, address expiry (0xE0 height, 0xE1 time) is
 * understood; any other MUST-understand item makes the address unsupported, so it decodes to null.
 * ZIP 273 (draft, NU8) adds the post-quantum receiver, typecode 0x04 (provisional): a scheme byte
 * and the 32-byte lock commitment that a post-quantum output paying it carries on chain. It is
 * only valid in a `tu` address, at most once, beside at most an Orchard receiver.
 */

export interface UnifiedAddressComponents {
  network: "mainnet" | "testnet";
  /** 0 for `u…`; 2 for `zu…` (shielded-only) and `tu…` (transparent-enabled). */
  revision: 0 | 2;
  /** In the address's own (strictly ascending typecode) order. */
  receivers: UnifiedReceiver[];
  /** Revision 2 address expiry, when the address carries one. */
  expiry: { height: number | null; time: number | null } | null;
}

export type UnifiedReceiver =
  /**
   * Orchard has no standalone address format, so the receiver is carried as raw bytes in hex.
   * Never present it as an address: hex pasted into a wallet fails.
   */
  | { kind: "orchard"; receiverHex: string }
  | { kind: "sapling"; address: string }
  | { kind: "p2pkh" | "p2sh"; address: string }
  /**
   * A post-quantum (ZIP 273) receiver: payments to it are public transparent outputs locked to
   * `lock`. `address` is its canonical form, a `tu` address holding this receiver alone, which is
   * how every output paying it is shown.
   */
  | { kind: "post-quantum"; scheme: number; lock: string; address: string }
  | { kind: "unknown"; typecode: number };

type Network = "mainnet" | "testnet";
type Variant = "u" | "zu" | "tu";
const HRPS: Record<string, { network: Network; variant: Variant }> = {
  u: { network: "mainnet", variant: "u" },
  utest: { network: "testnet", variant: "u" },
  zu: { network: "mainnet", variant: "zu" },
  zutest: { network: "testnet", variant: "zu" },
  tu: { network: "mainnet", variant: "tu" },
  tutest: { network: "testnet", variant: "tu" },
};

const TYPECODE_P2PKH = 0x00;
const TYPECODE_P2SH = 0x01;
const TYPECODE_SAPLING = 0x02;
const TYPECODE_ORCHARD = 0x03;
/** ZIP 273's post-quantum receiver: one scheme byte and a 32-byte lock commitment. */
const TYPECODE_POST_QUANTUM = 0x04;
/** Revision 2 address expiry metadata: a height (4 bytes) and a time (8 bytes), little-endian. */
const TYPECODE_EXPIRY_HEIGHT = 0xe0;
const TYPECODE_EXPIRY_TIME = 0xe1;
/** Revision-0 addresses must not carry MUST-understand metadata (0xE0–0xFC). */
const MUST_UNDERSTAND_MIN = 0xe0;
const MUST_UNDERSTAND_MAX = 0xfc;
/** ZIP 316: Metadata Items are typecodes 0xC0–0xFC; every other item is a receiver. */
const isMetadata = (typecode: number) => typecode >= 0xc0 && typecode <= 0xfc;
/** ZIP 316: any typecode above this is invalid everywhere. */
const TYPECODE_CEILING = 0x02000000;

/** Standalone-form prefixes/HRPs per network, for re-encoding receivers. */
const STANDALONE = {
  mainnet: { p2pkh: [0x1c, 0xb8], p2sh: [0x1c, 0xbd], saplingHrp: "zs" },
  testnet: { p2pkh: [0x1d, 0x25], p2sh: [0x1c, 0xba], saplingHrp: "ztestsapling" },
} as const;

interface RawItem {
  typecode: number;
  bytes: Uint8Array;
}

/** Bitcoin-style compactSize. Returns null on truncation or a non-minimal encoding. */
function readCompactSize(
  bytes: Uint8Array,
  offset: number,
): { value: number; next: number } | null {
  const first = bytes[offset];
  if (first === undefined) return null;
  if (first < 0xfd) return { value: first, next: offset + 1 };
  const width = first === 0xfd ? 2 : first === 0xfe ? 4 : 8;
  if (offset + 1 + width > bytes.length) return null;
  let value = 0;
  for (let i = width - 1; i >= 0; i--) value = value * 256 + bytes[offset + 1 + i]!;
  // Minimal-encoding check; 8-byte values are beyond the typecode ceiling anyway.
  const minimal =
    (width === 2 && value >= 0xfd) ||
    (width === 4 && value > 0xffff) ||
    (width === 8 && value > 0xffffffff);
  if (!minimal || !Number.isSafeInteger(value)) return null;
  return { value, next: offset + 1 + width };
}

function writeCompactSize(value: number): number[] {
  if (value < 0xfd) return [value];
  if (value <= 0xffff) return [0xfd, value & 0xff, value >> 8];
  return [0xfe, value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >> 24) & 0xff];
}

function requiredLength(typecode: number): number | null {
  switch (typecode) {
    case TYPECODE_P2PKH:
    case TYPECODE_P2SH:
      return 20;
    case TYPECODE_SAPLING:
    case TYPECODE_ORCHARD:
      return 43;
    case TYPECODE_POST_QUANTUM:
      return 33;
    case TYPECODE_EXPIRY_HEIGHT:
      return 4;
    case TYPECODE_EXPIRY_TIME:
      return 8;
    default:
      return null;
  }
}

function parseItems(payload: Uint8Array, variant: Variant): RawItem[] | null {
  const items: RawItem[] = [];
  let offset = 0;
  let previousTypecode = -1;
  while (offset < payload.length) {
    const typecode = readCompactSize(payload, offset);
    if (!typecode) return null;
    const length = readCompactSize(payload, typecode.next);
    if (!length) return null;
    const end = length.next + length.value;
    if (end > payload.length) return null;
    // Strictly ascending covers the no-duplicates rule too.
    if (typecode.value <= previousTypecode) return null;
    if (typecode.value >= TYPECODE_CEILING) return null;
    const mustUnderstand =
      typecode.value >= MUST_UNDERSTAND_MIN && typecode.value <= MUST_UNDERSTAND_MAX;
    const understood =
      typecode.value === TYPECODE_EXPIRY_HEIGHT || typecode.value === TYPECODE_EXPIRY_TIME;
    // Revision 0 forbids them; revision 2 makes an unknown one unsupported, never ignorable.
    if (mustUnderstand && (variant === "u" || !understood)) return null;
    const expected = requiredLength(typecode.value);
    if (expected !== null && length.value !== expected) return null;
    items.push({ typecode: typecode.value, bytes: payload.slice(length.next, end) });
    previousTypecode = typecode.value;
    offset = end;
  }
  if (!items.some((item) => !isMetadata(item.typecode))) return null;
  const typecodes = new Set(items.map((item) => item.typecode));
  if (typecodes.has(TYPECODE_P2PKH) && typecodes.has(TYPECODE_P2SH)) return null;
  const shielded = typecodes.has(TYPECODE_SAPLING) || typecodes.has(TYPECODE_ORCHARD);
  const transparent =
    typecodes.has(TYPECODE_P2PKH) ||
    typecodes.has(TYPECODE_P2SH) ||
    typecodes.has(TYPECODE_POST_QUANTUM);
  // Revision 0: at least one shielded receiver. `zu`: no transparent item, the post-quantum
  // receiver included (ZIP 273 makes it a transparent item).
  if (variant === "u" && !shielded) return null;
  if (variant === "zu" && transparent) return null;
  if (typecodes.has(TYPECODE_POST_QUANTUM)) {
    // ZIP 273: only in a `tu` address, and beside nothing but an Orchard receiver.
    if (variant !== "tu") return null;
    for (const t of [TYPECODE_P2PKH, TYPECODE_P2SH, TYPECODE_SAPLING]) {
      if (typecodes.has(t)) return null;
    }
  }
  return items;
}

/** The exact forward pipeline, for the round-trip guard. */
function encodeUnified(hrp: string, items: RawItem[]): string | null {
  const tlv: number[] = [];
  for (const item of items) {
    tlv.push(...writeCompactSize(item.typecode), ...writeCompactSize(item.bytes.length));
    for (const byte of item.bytes) tlv.push(byte);
  }
  const padding = new Uint8Array(16);
  for (let i = 0; i < hrp.length; i++) padding[i] = hrp.charCodeAt(i);
  const message = Uint8Array.from([...tlv, ...padding]);
  const jumbled = f4jumble(message);
  if (!jumbled) return null;
  const groups = convertBits(jumbled, 8, 5, true);
  if (!groups) return null;
  return bech32Encode(hrp, groups, "bech32m");
}

/** The canonical address of a post-quantum lock: a `tu` address holding that one receiver. */
export function postQuantumAddress(lockHex: string, network: Network, scheme = 1): string | null {
  if (!/^[0-9a-f]{64}$/.test(lockHex) || !Number.isInteger(scheme) || scheme < 0 || scheme > 255) {
    return null;
  }
  const bytes = new Uint8Array(33);
  bytes[0] = scheme;
  for (let i = 0; i < 32; i++) bytes[i + 1] = parseInt(lockHex.slice(i * 2, i * 2 + 2), 16);
  return encodeUnified(network === "mainnet" ? "tu" : "tutest", [
    { typecode: TYPECODE_POST_QUANTUM, bytes },
  ]);
}

/**
 * A post-quantum transaction side as the domain carries it: the lock, and the canonical address
 * that lock is paid at. The lock is all the chain records (scheme 1, Bonsai, is the one defined), so
 * the address is derived, never stored. An unparseable lock keeps `""`, the no-address convention.
 */
export function postQuantumSide(
  lock: string,
  valueZat: number,
  network: Network,
): { address: string; valueZat: number; pqLock: string } {
  return { address: canonicalPqAddress(lock, network), valueZat, pqLock: lock };
}

/**
 * Encoding costs a BLAKE2b over BigInt (~0.3 ms), and a busy lock appears on every row of its own
 * history, so the last few hundred are remembered. Bounded: the oldest is dropped first.
 */
const PQ_ADDRESS_MEMO_MAX = 512;
const pqAddressMemo = new Map<string, string>();

export function canonicalPqAddress(lock: string, network: Network): string {
  const key = `${network}:${lock}`;
  const held = pqAddressMemo.get(key);
  if (held !== undefined) return held;
  const address = postQuantumAddress(lock, network) ?? "";
  if (pqAddressMemo.size >= PQ_ADDRESS_MEMO_MAX) {
    pqAddressMemo.delete(pqAddressMemo.keys().next().value!);
  }
  pqAddressMemo.set(key, address);
  return address;
}

function standaloneFor(item: RawItem, network: Network): UnifiedReceiver {
  const forms = STANDALONE[network];
  switch (item.typecode) {
    case TYPECODE_ORCHARD:
      return {
        kind: "orchard",
        receiverHex: bytesToHex(item.bytes),
      };
    case TYPECODE_SAPLING: {
      const groups = convertBits(item.bytes, 8, 5, true);
      // convertBits with pad never fails on byte input; guarded for the compiler.
      return groups
        ? { kind: "sapling", address: bech32Encode(forms.saplingHrp, groups, "bech32") }
        : { kind: "unknown", typecode: item.typecode };
    }
    case TYPECODE_P2PKH:
    case TYPECODE_P2SH: {
      const prefix = item.typecode === TYPECODE_P2PKH ? forms.p2pkh : forms.p2sh;
      const payload = Uint8Array.from([...prefix, ...item.bytes]);
      return {
        kind: item.typecode === TYPECODE_P2PKH ? "p2pkh" : "p2sh",
        address: base58checkEncode(payload),
      };
    }
    case TYPECODE_POST_QUANTUM: {
      const lock = bytesToHex(item.bytes.subarray(1));
      const scheme = item.bytes[0]!;
      const address = postQuantumAddress(lock, network, scheme);
      return address
        ? { kind: "post-quantum", scheme, lock, address }
        : { kind: "unknown", typecode: item.typecode };
    }
    default:
      return { kind: "unknown", typecode: item.typecode };
  }
}

function readLittleEndian(bytes: Uint8Array): number {
  let value = 0;
  for (let i = bytes.length - 1; i >= 0; i--) value = value * 256 + bytes[i]!;
  return value;
}

/**
 * Far longer than any address with one receiver of each known kind. The format allows megabytes, and
 * decoding costs a hash over the whole length on the main thread.
 */
const MAX_UNIFIED_LENGTH = 2_048;

/**
 * Decode a unified address into its receivers, or null on any defect — bad checksum, wrong
 * HRP, bad padding, malformed TLV, out-of-order or duplicate typecodes, both transparent forms,
 * no shielded receiver, MUST-understand metadata, a failed round-trip. Never a partial answer.
 */
export function decodeUnifiedAddress(address: string): UnifiedAddressComponents | null {
  if (address.length > MAX_UNIFIED_LENGTH) return null;
  const decoded = bech32Decode(address);
  if (!decoded || decoded.variant !== "bech32m") return null;

  if (!Object.hasOwn(HRPS, decoded.hrp)) return null;
  const prefix = HRPS[decoded.hrp]!;
  const { network, variant } = prefix;

  const bytes = convertBits(decoded.data, 5, 8, false);
  if (!bytes) return null;
  const message = Uint8Array.from(bytes);
  if (message.length < F4JUMBLE_MIN_LENGTH || message.length > F4JUMBLE_MAX_LENGTH) return null;

  const unjumbled = f4jumbleInverse(message);
  if (!unjumbled) return null;

  // The last 16 bytes must be the HRP, zero-padded.
  const padding = unjumbled.subarray(unjumbled.length - 16);
  for (let i = 0; i < 16; i++) {
    const expected = i < decoded.hrp.length ? decoded.hrp.charCodeAt(i) : 0;
    if (padding[i] !== expected) return null;
  }

  const items = parseItems(unjumbled.subarray(0, unjumbled.length - 16), variant);
  if (!items) return null;

  // Round-trip guard: what we parsed must reproduce the input exactly.
  if (encodeUnified(decoded.hrp, items) !== address.toLowerCase()) return null;

  const metadata = (typecode: number) => items.find((item) => item.typecode === typecode);
  const expiryHeight = metadata(TYPECODE_EXPIRY_HEIGHT);
  const expiryTime = metadata(TYPECODE_EXPIRY_TIME);
  const time = expiryTime ? readLittleEndian(expiryTime.bytes) : null;
  // Past 2^53 seconds a number no longer holds the time exactly; such a date is no real expiry.
  if (time !== null && !Number.isSafeInteger(time)) return null;
  return {
    network,
    revision: variant === "u" ? 0 : 2,
    receivers: items
      .filter((item) => !isMetadata(item.typecode))
      .map((item) => standaloneFor(item, network)),
    expiry:
      expiryHeight || expiryTime
        ? {
            height: expiryHeight ? readLittleEndian(expiryHeight.bytes) : null,
            time,
          }
        : null,
  };
}
