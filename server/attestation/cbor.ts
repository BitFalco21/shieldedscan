/**
 * A minimal CBOR (RFC 8949) decoder for attestation documents: everything an AWS Nitro document
 * and its COSE envelope use, and strict about the rest.
 *
 * Strict because the input is a stranger's bytes: a duplicate map key would let two readers of one
 * document see different values, and trailing bytes would let a signed prefix carry unsigned
 * extras, so both are refused. Size, depth and every declared length are bounded before anything
 * is allocated. Indefinite lengths are accepted because the hub's payload is an indefinite map.
 * Tags, floats and undefined are refused: nothing in a Nitro document uses them.
 */

export type CborValue =
  number | bigint | string | Uint8Array | boolean | null | CborValue[] | CborMap;

/** A map with integer or text keys, the only kinds a Nitro document uses. */
export type CborMap = Map<number | string, CborValue>;

export class CborError extends Error {}

export const MAX_CBOR_BYTES = 64 * 1024;
export const MAX_CBOR_DEPTH = 16;

const BREAK = Symbol("break");

/** Decodes exactly one item spanning all of `bytes`. */
export function decodeCbor(bytes: Uint8Array): CborValue {
  if (bytes.length > MAX_CBOR_BYTES) throw new CborError("document too large");
  const reader = new Reader(bytes);
  const value = reader.item(0);
  if (value === BREAK) throw new CborError("unexpected break");
  if (reader.offset !== bytes.length) throw new CborError("trailing bytes");
  return value;
}

class Reader {
  offset = 0;
  constructor(private readonly bytes: Uint8Array) {}

  private byte(): number {
    if (this.offset >= this.bytes.length) throw new CborError("truncated");
    return this.bytes[this.offset++]!;
  }

  private take(n: number): Uint8Array {
    if (n > this.bytes.length - this.offset) throw new CborError("truncated");
    const out = this.bytes.subarray(this.offset, this.offset + n);
    this.offset += n;
    return out;
  }

  /** The argument after an initial byte: a length or an integer value, or null if indefinite. */
  private argument(info: number): number | bigint | null {
    if (info < 24) return info;
    if (info === 24) return this.byte();
    if (info === 25) return (this.byte() << 8) | this.byte();
    if (info === 26)
      return ((this.byte() << 24) >>> 0) + ((this.byte() << 16) | (this.byte() << 8) | this.byte());
    if (info === 27) {
      let v = 0n;
      for (let i = 0; i < 8; i += 1) v = (v << 8n) | BigInt(this.byte());
      return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v;
    }
    if (info === 31) return null;
    throw new CborError("reserved additional information");
  }

  /** A length no larger than what is left: a declared length can never allocate more. */
  private length(info: number): number | null {
    const n = this.argument(info);
    if (n === null) return null;
    if (typeof n === "bigint" || n > this.bytes.length - this.offset) {
      throw new CborError("length exceeds document");
    }
    return n;
  }

  item(depth: number): CborValue | typeof BREAK {
    if (depth > MAX_CBOR_DEPTH) throw new CborError("nested too deeply");
    const initial = this.byte();
    const major = initial >> 5;
    const info = initial & 0x1f;
    switch (major) {
      case 0: {
        const v = this.argument(info);
        if (v === null) throw new CborError("indefinite integer");
        return v;
      }
      case 1: {
        const v = this.argument(info);
        if (v === null) throw new CborError("indefinite integer");
        if (typeof v === "bigint") return -1n - v;
        return v < Number.MAX_SAFE_INTEGER ? -1 - v : -1n - BigInt(v);
      }
      case 2:
        return this.string(info, 2);
      case 3: {
        const raw = this.string(info, 3);
        try {
          return new TextDecoder("utf-8", { fatal: true }).decode(raw);
        } catch {
          throw new CborError("invalid UTF-8");
        }
      }
      case 4:
        return this.array(info, depth);
      case 5:
        return this.map(info, depth);
      case 6:
        throw new CborError("tags are not accepted");
      default:
        if (info === 20) return false;
        if (info === 21) return true;
        if (info === 22) return null;
        if (info === 31) return BREAK;
        throw new CborError("unsupported simple value or float");
    }
  }

  /** A byte or text string's bytes; an indefinite one is chunks of its own major type. */
  private string(info: number, major: number): Uint8Array {
    const n = this.length(info);
    if (n !== null) return this.take(n);
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const initial = this.byte();
      if (initial === 0xff) break;
      if (initial >> 5 !== major || (initial & 0x1f) === 31) {
        throw new CborError("bad chunk in indefinite string");
      }
      const chunk = this.take(this.length(initial & 0x1f) ?? 0);
      chunks.push(chunk);
      total += chunk.length;
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }

  private array(info: number, depth: number): CborValue[] {
    const n = this.length(info);
    const out: CborValue[] = [];
    while (n === null || out.length < n) {
      const v = this.item(depth + 1);
      if (v === BREAK) {
        if (n !== null) throw new CborError("unexpected break");
        break;
      }
      out.push(v);
    }
    return out;
  }

  private map(info: number, depth: number): CborMap {
    const n = this.length(info);
    const out: CborMap = new Map();
    while (n === null || out.size < n) {
      const key = this.item(depth + 1);
      if (key === BREAK) {
        if (n !== null) throw new CborError("unexpected break");
        break;
      }
      if (typeof key !== "string" && typeof key !== "number") {
        throw new CborError("map keys must be integers or text");
      }
      if (out.has(key)) throw new CborError("duplicate map key");
      const value = this.item(depth + 1);
      if (value === BREAK) throw new CborError("map ends after a key");
      out.set(key, value);
    }
    return out;
  }
}

/** The head of a definite-length item, for the few structures this module encodes. */
export function cborHead(major: number, length: number): Uint8Array {
  const m = major << 5;
  if (length < 24) return Uint8Array.of(m | length);
  if (length < 0x100) return Uint8Array.of(m | 24, length);
  if (length < 0x10000) return Uint8Array.of(m | 25, length >> 8, length & 0xff);
  return Uint8Array.of(
    m | 26,
    length >>> 24,
    (length >> 16) & 0xff,
    (length >> 8) & 0xff,
    length & 0xff,
  );
}
