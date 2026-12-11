import { type CborMap, type CborValue, CborError, decodeCbor } from "./cbor";

/**
 * The AWS Nitro attestation document: the COSE payload, a CBOR map whose fields are fixed by AWS
 * ("Nitro Enclaves attestation process", the `AttestationDocument` CDDL). Every field is typed and
 * bounded here, and a key AWS does not define is refused, so nothing downstream reads a field this
 * parser did not check.
 */
export interface NitroDocument {
  moduleId: string;
  /** Unix milliseconds, from the enclave's clock. */
  timestampMs: number;
  /** Platform configuration registers by index, each a SHA-384 digest (48 bytes). */
  pcrs: Map<number, Uint8Array>;
  /** The leaf certificate (DER) whose key signed the document. */
  certificate: Uint8Array;
  /** The chain above the leaf, DER, root first. */
  cabundle: Uint8Array[];
  publicKey: Uint8Array | null;
  userData: Uint8Array | null;
  nonce: Uint8Array | null;
}

const KNOWN_KEYS = new Set([
  "module_id",
  "digest",
  "timestamp",
  "pcrs",
  "certificate",
  "cabundle",
  "public_key",
  "user_data",
  "nonce",
]);

const MAX_FIELD_BYTES = 1024;
const MAX_PCRS = 32;
/** The document's `digest` is SHA384, so every register is one SHA-384 value. */
const PCR_BYTES = 48;

function bytesField(v: CborValue | undefined, name: string, max: number): Uint8Array {
  if (!(v instanceof Uint8Array) || v.length === 0 || v.length > max) {
    throw new CborError(`${name} is not a byte string of 1 to ${max} bytes`);
  }
  return v;
}

function optionalBytes(v: CborValue | undefined, name: string): Uint8Array | null {
  if (v === undefined || v === null) return null;
  if (!(v instanceof Uint8Array) || v.length > MAX_FIELD_BYTES) {
    throw new CborError(`${name} is not a byte string of at most ${MAX_FIELD_BYTES} bytes`);
  }
  return v;
}

/** Throws `CborError` on anything that is not a well-formed Nitro document. */
export function parseNitroDocument(payload: Uint8Array): NitroDocument {
  const value = decodeCbor(payload);
  if (!(value instanceof Map)) throw new CborError("document is not a map");
  const doc = value as CborMap;
  for (const key of doc.keys()) {
    if (typeof key !== "string" || !KNOWN_KEYS.has(key)) {
      throw new CborError("document carries a field AWS does not define");
    }
  }
  const moduleId = doc.get("module_id");
  if (typeof moduleId !== "string" || moduleId.length === 0 || moduleId.length > 256) {
    throw new CborError("module_id is not a short text string");
  }
  if (doc.get("digest") !== "SHA384") throw new CborError("digest is not SHA384");
  const timestamp = doc.get("timestamp");
  if (typeof timestamp !== "number" || !Number.isSafeInteger(timestamp) || timestamp <= 0) {
    throw new CborError("timestamp is not a positive integer");
  }
  const rawPcrs = doc.get("pcrs");
  if (!(rawPcrs instanceof Map) || rawPcrs.size === 0 || rawPcrs.size > MAX_PCRS) {
    throw new CborError("pcrs is not a map of 1 to 32 registers");
  }
  const pcrs = new Map<number, Uint8Array>();
  for (const [index, register] of rawPcrs) {
    if (typeof index !== "number" || index < 0 || index >= MAX_PCRS) {
      throw new CborError("a PCR index is out of range");
    }
    if (!(register instanceof Uint8Array) || register.length !== PCR_BYTES) {
      throw new CborError("a PCR is not 48 bytes");
    }
    pcrs.set(index, register);
  }
  const cabundle = doc.get("cabundle");
  if (!Array.isArray(cabundle) || cabundle.length === 0 || cabundle.length > 8) {
    throw new CborError("cabundle is not a list of 1 to 8 certificates");
  }
  return {
    moduleId,
    timestampMs: timestamp,
    pcrs,
    certificate: bytesField(doc.get("certificate"), "certificate", MAX_FIELD_BYTES),
    cabundle: cabundle.map((c) => bytesField(c, "cabundle entry", MAX_FIELD_BYTES)),
    publicKey: optionalBytes(doc.get("public_key"), "public_key"),
    userData: optionalBytes(doc.get("user_data"), "user_data"),
    nonce: optionalBytes(doc.get("nonce"), "nonce"),
  };
}
