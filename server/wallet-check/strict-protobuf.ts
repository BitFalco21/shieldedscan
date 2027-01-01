/**
 * A protobuf reader for answers from servers we do not run. It refuses what a tolerant reader passes
 * over: a single value sent twice, for one, is read as the first by some programs and as the last by
 * wallets, so an answer could look right here and be wrong there. Anything odd is `Unreadable`, which
 * is a result of its own and never a "complete".
 */
export class Unreadable extends Error {}

/** What a field number may hold. `bytes` can fix the length; `many` may come more than once. */
export type FieldRule =
  { kind: "number" } | { kind: "bytes"; length?: number } | { kind: "message"; many: boolean };

export type Schema = Readonly<Record<number, FieldRule>>;

export interface ReadFields {
  number(field: number): number | null;
  bytes(field: number): Buffer | null;
  /** In the order they came. */
  messages(field: number): Buffer[];
}

/**
 * How many fields one whole answer may hold. The cap on its bytes does not bound memory: two bytes make
 * an empty spend, and each costs a hundred here. Several times what the fullest request can bring.
 */
const MAX_FIELDS = 200_000;
/** Fields we do not know come with a new version of the format: a few, never hundreds. */
const MAX_UNKNOWN = 16;

/** Shared by every message of one answer. */
export class AnswerBudget {
  #fields = 0;
  readonly unknown = new Set<string>();

  constructor(private readonly maxUnknown = MAX_UNKNOWN) {}

  spend(): void {
    this.#fields += 1;
    if (this.#fields > MAX_FIELDS) throw new Unreadable("too many fields");
  }

  note(field: string): void {
    this.unknown.add(field);
    if (this.unknown.size > this.maxUnknown) throw new Unreadable("too many unknown fields");
  }
}

/** Protobuf's own limit on a field number. */
const MAX_FIELD_NUMBER = 2 ** 29 - 1;
const MAX_VARINT_BYTES = 10;
const VARINT = 0;
const FIXED64 = 1;
const BYTES = 2;
const FIXED32 = 5;

function readVarint(buf: Buffer, start: number): { value: number; next: number } {
  let value = 0n;
  for (let i = 0; i < MAX_VARINT_BYTES; i++) {
    const byte = buf[start + i];
    if (byte === undefined) throw new Unreadable("cut short");
    value |= BigInt(byte & 0x7f) << BigInt(7 * i);
    if ((byte & 0x80) === 0) {
      if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Unreadable("number too large");
      return { value: Number(value), next: start + i + 1 };
    }
  }
  throw new Unreadable("number too long");
}

/** Reads one message. Fields that `schema` does not name are noted as `where.number`, not judged. */
export function readMessage(
  buf: Buffer,
  schema: Schema,
  budget: AnswerBudget = new AnswerBudget(),
  where = "message",
): ReadFields {
  const onUnknown = (field: number): void => budget.note(`${where}.${field}`);
  const numbers = new Map<number, number>();
  const blobs = new Map<number, Buffer[]>();
  let at = 0;
  const take = (length: number): Buffer => {
    if (at + length > buf.length) throw new Unreadable("cut short");
    const part = buf.subarray(at, at + length);
    at += length;
    return part;
  };
  while (at < buf.length) {
    budget.spend();
    const key = readVarint(buf, at);
    at = key.next;
    const field = Math.floor(key.value / 8);
    const wire = key.value % 8;
    const rule = schema[field];
    if (field === 0 || field > MAX_FIELD_NUMBER) throw new Unreadable(`field ${field}`);
    if (wire === VARINT) {
      const v = readVarint(buf, at);
      at = v.next;
      if (rule === undefined) onUnknown(field);
      else if (rule.kind !== "number") throw new Unreadable(`field ${field}: wrong type`);
      else if (numbers.has(field)) throw new Unreadable(`field ${field}: sent twice`);
      else numbers.set(field, v.value);
    } else if (wire === BYTES) {
      const length = readVarint(buf, at);
      at = length.next;
      const part = take(length.value);
      if (rule === undefined) {
        onUnknown(field);
        continue;
      }
      if (rule.kind === "number") throw new Unreadable(`field ${field}: wrong type`);
      if (rule.kind === "bytes" && rule.length !== undefined && part.length !== rule.length)
        throw new Unreadable(`field ${field}: ${part.length} bytes, not ${rule.length}`);
      const before = blobs.get(field) ?? [];
      if (before.length > 0 && !(rule.kind === "message" && rule.many))
        throw new Unreadable(`field ${field}: sent twice`);
      before.push(part);
      blobs.set(field, before);
    } else if ((wire === FIXED64 || wire === FIXED32) && rule === undefined) {
      take(wire === FIXED64 ? 8 : 4);
      onUnknown(field);
    } else throw new Unreadable(`field ${field}: wire type ${wire}`);
  }
  return {
    number: (field) => numbers.get(field) ?? null,
    bytes: (field) => blobs.get(field)?.[0] ?? null,
    messages: (field) => blobs.get(field) ?? [],
  };
}

const FRAME_HEADER_BYTES = 5;

/** The messages of a gRPC stream: each has one byte for compression, which we never ask for, and a length. */
export function readFrames(buf: Buffer): Buffer[] {
  const out: Buffer[] = [];
  for (let at = 0; at < buf.length;) {
    if (at + FRAME_HEADER_BYTES > buf.length) throw new Unreadable("cut short");
    if (buf[at] !== 0) throw new Unreadable("compressed, which we did not ask for");
    const end = at + FRAME_HEADER_BYTES + buf.readUInt32BE(at + 1);
    if (end > buf.length) throw new Unreadable("cut short");
    out.push(buf.subarray(at + FRAME_HEADER_BYTES, end));
    at = end;
  }
  return out;
}
