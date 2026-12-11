import { type CborMap, CborError, cborHead, decodeCbor } from "./cbor";

/**
 * COSE_Sign1 (RFC 9052 §4.2), the envelope a Nitro attestation document arrives in: an untagged
 * array of the protected header (a byte string holding a CBOR map), the unprotected header, the
 * payload and the signature.
 */

/** ES384 (ECDSA with SHA-384) in COSE's algorithm registry: the only one a Nitro enclave signs with. */
export const COSE_ALG_ES384 = -35;
/** The `alg` label in a COSE header map. */
const ALG_LABEL = 1;

export interface CoseSign1 {
  /** The protected header exactly as received: it is signed in this form, never re-encoded. */
  protectedBytes: Uint8Array;
  /** The `alg` the protected header names, or null when it names none. */
  alg: number | null;
  /** The payload exactly as received. */
  payload: Uint8Array;
  signature: Uint8Array;
}

/** Throws `CborError` on anything that is not a COSE_Sign1. */
export function parseCoseSign1(bytes: Uint8Array): CoseSign1 {
  const value = decodeCbor(bytes);
  if (!Array.isArray(value) || value.length !== 4) throw new CborError("not a COSE_Sign1 array");
  const [protectedBytes, unprotected, payload, signature] = value;
  if (
    !(protectedBytes instanceof Uint8Array) ||
    !(unprotected instanceof Map) ||
    !(payload instanceof Uint8Array) ||
    !(signature instanceof Uint8Array)
  ) {
    throw new CborError("COSE_Sign1 fields have the wrong types");
  }
  // An empty protected header is the zero-length string; anything else must be a map.
  const header = protectedBytes.length === 0 ? new Map() : decodeCbor(protectedBytes);
  if (!(header instanceof Map)) throw new CborError("protected header is not a map");
  const alg = (header as CborMap).get(ALG_LABEL);
  return {
    protectedBytes,
    // The algorithm is read from the protected header only: an unprotected one is not signed.
    alg: typeof alg === "number" ? alg : null,
    payload,
    signature,
  };
}

/** The bytes a COSE_Sign1 signature covers: `["Signature1", protected, h'', payload]`. */
export function sigStructure(protectedBytes: Uint8Array, payload: Uint8Array): Uint8Array {
  const context = new TextEncoder().encode("Signature1");
  const parts = [
    cborHead(4, 4),
    cborHead(3, context.length),
    context,
    cborHead(2, protectedBytes.length),
    protectedBytes,
    cborHead(2, 0),
    cborHead(2, payload.length),
    payload,
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
