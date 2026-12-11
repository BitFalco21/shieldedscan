import { type KeyObject, X509Certificate, generateKeyPairSync, sign } from "node:crypto";
import { cborHead } from "../../cbor";
import { sigStructure } from "../../cose";

/**
 * A throwaway P-384 certificate chain and a Nitro-shaped document signer, built in memory so the
 * failure cases that need a SIGNED document (a debug enclave, a wrong algorithm, a wrong nonce)
 * can be tested without committing a private key. Node can parse X.509 but not issue it, hence the
 * small DER writer.
 */

const der = (tag: number, content: Uint8Array): Uint8Array => {
  const n = content.length;
  const len = n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : [0x82, n >> 8, n & 0xff];
  return Uint8Array.from([tag, ...len, ...content]);
};
const cat = (...parts: Uint8Array[]): Uint8Array => Uint8Array.from(parts.flatMap((p) => [...p]));
const seq = (...parts: Uint8Array[]) => der(0x30, cat(...parts));
const oid = (dotted: string): Uint8Array => {
  const [a, b, ...rest] = dotted.split(".").map(Number);
  const body = [a! * 40 + b!];
  for (const n of rest) {
    const chunk = [n & 0x7f];
    for (let v = n >> 7; v > 0; v >>= 7) chunk.unshift((v & 0x7f) | 0x80);
    body.push(...chunk);
  }
  return der(0x06, Uint8Array.from(body));
};
const name = (cn: string) =>
  seq(der(0x31, seq(oid("2.5.4.3"), der(0x0c, new TextEncoder().encode(cn)))));
const time = (ms: number) => {
  const iso = new Date(ms).toISOString().replace(/[-:T]/g, "").slice(0, 14);
  return der(0x18, new TextEncoder().encode(`${iso}Z`));
};
const ECDSA_SHA384 = seq(oid("1.2.840.10045.4.3.3"));

export interface TestCert {
  cert: X509Certificate;
  key: KeyObject;
}

let serial = 1;

/** One certificate, issued by `issuer` (or self-signed), valid over `[fromMs, toMs]`. */
export function issue(
  cn: string,
  opts: { issuer?: TestCert; ca: boolean; fromMs: number; toMs: number },
): TestCert {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-384" });
  const spki = new Uint8Array(publicKey.export({ type: "spki", format: "der" }));
  const issuerName = opts.issuer ? opts.issuer.cert.subject.replace(/^CN=/, "") : cn;
  const basicConstraints = seq(
    oid("2.5.29.19"),
    der(0x01, Uint8Array.of(0xff)),
    der(0x04, opts.ca ? seq(der(0x01, Uint8Array.of(0xff))) : seq()),
  );
  const tbs = seq(
    der(0xa0, der(0x02, Uint8Array.of(2))),
    der(0x02, Uint8Array.of(serial++)),
    ECDSA_SHA384,
    name(issuerName),
    seq(time(opts.fromMs), time(opts.toMs)),
    name(cn),
    spki,
    der(0xa3, seq(basicConstraints)),
  );
  const signer = opts.issuer?.key ?? privateKey;
  const signature = sign("sha384", tbs, { key: signer, dsaEncoding: "der" });
  const cert = seq(tbs, ECDSA_SHA384, der(0x03, cat(Uint8Array.of(0), signature)));
  return { cert: new X509Certificate(cert), key: privateKey };
}

/** A tiny CBOR encoder for the shapes a Nitro document uses; `indefinite` maps mimic the hub. */
export type TestCbor =
  number | string | Uint8Array | null | TestCbor[] | Map<number | string, TestCbor>;

export function encodeCbor(v: TestCbor, indefinite = false): Uint8Array {
  if (v === null) return Uint8Array.of(0xf6);
  if (typeof v === "number") {
    // Millisecond timestamps need the 8-byte form, which the production head writer never emits.
    if (v > 0xffffffff) {
      const b = Buffer.alloc(9);
      b[0] = 0x1b;
      b.writeBigUInt64BE(BigInt(v), 1);
      return new Uint8Array(b);
    }
    return v >= 0 ? cborHead(0, v) : cborHead(1, -1 - v);
  }
  if (typeof v === "string") {
    const b = new TextEncoder().encode(v);
    return cat(cborHead(3, b.length), b);
  }
  if (v instanceof Uint8Array) return cat(cborHead(2, v.length), v);
  if (Array.isArray(v)) return cat(cborHead(4, v.length), ...v.map((x) => encodeCbor(x)));
  const entries = [...v].flatMap(([k, x]) => [encodeCbor(k), encodeCbor(x)]);
  return indefinite
    ? cat(Uint8Array.of(0xbf), ...entries, Uint8Array.of(0xff))
    : cat(cborHead(5, v.size), ...entries);
}

export interface TestEnclave {
  root: TestCert;
  intermediate: TestCert;
  leaf: TestCert;
}

/** A root, one intermediate and a leaf, all valid around `nowMs`. */
export function testEnclave(nowMs: number): TestEnclave {
  const span = { fromMs: nowMs - 3_600_000, toMs: nowMs + 3_600_000 };
  const root = issue("test-root", { ca: true, ...span });
  const intermediate = issue("test-intermediate", { issuer: root, ca: true, ...span });
  const leaf = issue("test-leaf", { issuer: intermediate, ca: false, ...span });
  return { root, intermediate, leaf };
}

export interface DocumentOptions {
  nonce: Uint8Array;
  timestampMs: number;
  pcr?: (index: number) => Uint8Array;
  userData?: Uint8Array | null;
  alg?: number;
  /** Fields replaced or added after the defaults. */
  extra?: Array<[string, TestCbor]>;
}

/** A COSE_Sign1-wrapped Nitro document signed by `enclave.leaf`. */
export function signedDocument(enclave: TestEnclave, opts: DocumentOptions): Uint8Array {
  const pcr = opts.pcr ?? ((i: number) => new Uint8Array(48).fill(i + 1));
  const fields = new Map<string, TestCbor>([
    ["module_id", "test-module"],
    ["digest", "SHA384"],
    ["timestamp", opts.timestampMs],
    ["pcrs", new Map(Array.from({ length: 16 }, (_, i) => [i, pcr(i)] as const))],
    ["certificate", new Uint8Array(enclave.leaf.cert.raw)],
    [
      "cabundle",
      [new Uint8Array(enclave.root.cert.raw), new Uint8Array(enclave.intermediate.cert.raw)],
    ],
    ["public_key", null],
    ["user_data", opts.userData ?? null],
    ["nonce", opts.nonce],
  ]);
  for (const [k, v] of opts.extra ?? []) fields.set(k, v);
  const payload = encodeCbor(fields, true);
  const protectedBytes = encodeCbor(new Map([[1, opts.alg ?? -35]]));
  const signature = sign("sha384", sigStructure(protectedBytes, payload), {
    key: enclave.leaf.key,
    dsaEncoding: "ieee-p1363",
  });
  return encodeCbor([protectedBytes, new Map(), payload, new Uint8Array(signature)]);
}
