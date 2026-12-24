import { blake2b } from "./encoding/blake2b";
import { bytesToHex, hexToBytes } from "./encoding/hex";

/** A Bonsai signature and public key, in bytes (ZIP 273's `SignatureBytes`, `PublicKeyBytes`). */
export const PQ_SIGNATURE_BYTES = 7_812;
export const PQ_PUBLIC_KEY_BYTES = 40;
/**
 * The longest body read. A template names each key in 42 bytes, so this holds hundreds of keys; a
 * longer body is hashed on the main thread for as long as its author chose.
 */
const MAX_PQ_BODY_BYTES = 16_384;

const OP_CHECKPQSIG = 0xba;
const OP_CHECKPQSIGADD = 0xbc;
const OP_NUMEQUAL = 0x9c;
const OP_GREATERTHANOREQUAL = 0xa2;
const PUSH_KEY = 0x28; // a 40-byte push
const PERSONALIZATION = new TextEncoder().encode("ZcashIP273Script");

/**
 * Who must sign to spend a post-quantum coin: `required` of `keys` (hex, 40 bytes each), in the
 * order the body lists them. One key and one required is ZIP 273's single-key body.
 */
export interface PqPolicy {
  required: number;
  keys: string[];
}

/** What one post-quantum input's script shows. Every figure is read off the script itself. */
export interface PqInputSpend {
  /** Index of the input in the transaction's `transparentInputs`. */
  inputIndex: number;
  /** The input script's length in bytes, push encodings included. */
  scriptBytes: number;
  /**
   * Signatures the script carries, counted only when its body is a template: an argument of a
   * signature's size is not a signature unless the body checks it. Null otherwise.
   */
  signatures: number | null;
  /** Its body's policy; null when the body is no threshold template (`pqBodyPolicy`). */
  policy: PqPolicy | null;
  /** Whether each of `policy.keys` signed this spend; null with the policy. */
  signed: boolean[] | null;
  /**
   * Spends of this input's address on chain as of when it was read, one per input. Sent only when
   * every key of the policy signs every spend, where it is a floor on each key's signatures; null
   * otherwise, or when it could not be read.
   */
  addressSpends: number | null;
}

/** The pushed items of a script made only of pushes, or null for anything else. */
function pushes(bytes: Uint8Array): Uint8Array[] | null {
  const items: Uint8Array[] = [];
  let i = 0;
  while (i < bytes.length) {
    const op = bytes[i]!;
    let length: number;
    let header: number;
    if (op === 0x4f || (op >= 0x51 && op <= 0x60)) {
      // OP_1NEGATE and OP_1..OP_16 push one byte. ZIP 273's shortest-push rule makes them the
      // only encoding of those values, an OP_IF selector of 0x01 among them.
      items.push(Uint8Array.of(op === 0x4f ? 0x81 : op - 0x50));
      i += 1;
      continue;
    }
    if (op === 0) {
      length = 0;
      header = 1;
    } else if (op <= 0x4b) {
      length = op;
      header = 1;
    } else if (op === 0x4c && i + 1 < bytes.length) {
      length = bytes[i + 1]!;
      header = 2;
    } else if (op === 0x4d && i + 2 < bytes.length) {
      length = bytes[i + 1]! | (bytes[i + 2]! << 8);
      header = 3;
    } else if (op === 0x4e && i + 4 < bytes.length) {
      length =
        (bytes[i + 1]! | (bytes[i + 2]! << 8) | (bytes[i + 3]! << 16) | (bytes[i + 4]! << 24)) >>>
        0;
      header = 5;
    } else {
      return null;
    }
    if (i + header + length > bytes.length) return null;
    items.push(bytes.subarray(i + header, i + header + length));
    i += header + length;
  }
  return items;
}

/**
 * The number a body pushes as a threshold: OP_1..OP_16, or a minimal push of one or two bytes
 * (a script number, little-endian, sign in the top bit), positive. A body holds at most 200 keys.
 */
function smallNumber(body: Uint8Array, at: number): { value: number; next: number } | null {
  const op = body[at];
  if (op === undefined) return null;
  if (op >= 0x51 && op <= 0x60) return { value: op - 0x50, next: at + 1 };
  if ((op !== 0x01 && op !== 0x02) || at + op >= body.length) return null;
  const bytes = body.subarray(at + 1, at + 1 + op);
  const top = bytes[bytes.length - 1]!;
  if (top & 0x80) return null; // negative
  if (top === 0 && (bytes.length === 1 || (bytes[bytes.length - 2]! & 0x80) === 0)) return null;
  const value = bytes.length === 1 ? bytes[0]! : bytes[0]! | (bytes[1]! << 8);
  // OP_1..OP_16 is the shortest form below 17.
  return value >= 17 ? { value, next: at + 1 + op } : null;
}

/**
 * The policy a body states, when it is one of the threshold templates: the single-key body
 * (`<pk> OP_CHECKPQSIG`), or k of n keys as ZIP 273 writes it (`<A> OP_CHECKPQSIG <B>
 * OP_CHECKPQSIGADD … OP_k OP_NUMEQUAL`). Two equivalent spellings are read too: a count started
 * at zero (`OP_0 <A> OP_CHECKPQSIGADD …`) and a final `OP_GREATERTHANOREQUAL` ("at least k").
 * Anything else, a timelock for one, is null: its policy is not read here.
 */
export function pqBodyPolicy(body: Uint8Array): PqPolicy | null {
  const keys: string[] = [];
  let at = 0;
  const countFromZero = body[0] === 0x00;
  if (countFromZero) at = 1;
  while (at < body.length && body[at] === PUSH_KEY) {
    if (at + 1 + PQ_PUBLIC_KEY_BYTES >= body.length) return null;
    const op = body[at + 1 + PQ_PUBLIC_KEY_BYTES];
    const expected = keys.length === 0 && !countFromZero ? OP_CHECKPQSIG : OP_CHECKPQSIGADD;
    if (op !== expected) return null;
    keys.push(bytesToHex(body.subarray(at + 1, at + 1 + PQ_PUBLIC_KEY_BYTES)));
    at += 2 + PQ_PUBLIC_KEY_BYTES;
  }
  if (keys.length === 0 || new Set(keys).size !== keys.length) return null;
  if (at === body.length) {
    return keys.length === 1 && !countFromZero ? { required: 1, keys } : null;
  }
  const k = smallNumber(body, at);
  const last = body[body.length - 1];
  if (k === null || k.next !== body.length - 1) return null;
  if (last !== OP_NUMEQUAL && last !== OP_GREATERTHANOREQUAL) return null;
  if (k.value < 1 || k.value > keys.length) return null;
  return { required: k.value, keys };
}

/**
 * One post-quantum input script, read against the lock of the coin it spends. Null when the
 * script is not a run of pushes, or its body does not hash to `lock`: then the script is not the
 * one that spent that coin, and nothing in it is reported.
 */
export function readPqInputScript(
  scriptHex: string,
  lock: string,
): Omit<PqInputSpend, "inputIndex" | "addressSpends"> | null {
  let bytes: Uint8Array;
  try {
    bytes = hexToBytes(scriptHex);
  } catch {
    return null;
  }
  const items = pushes(bytes);
  if (items === null || items.length === 0) return null;
  const body = items[items.length - 1]!;
  if (body.length > MAX_PQ_BODY_BYTES) return null;
  if (pqCommitment(body) !== lock.toLowerCase()) return null;
  const args = items.slice(0, -1);
  const policy = pqBodyPolicy(body);
  // A template spends with one argument per key, in reverse key order, each a signature or empty.
  if (
    policy === null ||
    args.length !== policy.keys.length ||
    !args.every((a) => a.length === 0 || a.length === PQ_SIGNATURE_BYTES)
  ) {
    return { scriptBytes: bytes.length, signatures: null, policy: null, signed: null };
  }
  const signed = policy.keys.map((_, i) => args[args.length - 1 - i]!.length > 0);
  return {
    scriptBytes: bytes.length,
    signatures: signed.filter(Boolean).length,
    policy,
    signed,
  };
}

/** The commitment of a body: BLAKE2b-256 with ZIP 273's personalization, hex. */
export function pqCommitment(body: Uint8Array): string {
  return bytesToHex(blake2b(body, 32, PERSONALIZATION));
}
