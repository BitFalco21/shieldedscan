import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodeCbor } from "../cbor";
import { parseCoseSign1 } from "../cose";
import { AWS_NITRO_ROOT_SHA256, connectionBinding, sha256Hex, verifyEvidence } from "../verify";
import { encodeCbor, signedDocument, testEnclave } from "./support/test-pki";

/** A real hub answer, captured 2026-12-11 (`__fixtures__/hub-attestation-20261211.json`). */
const fixture = JSON.parse(
  readFileSync("server/attestation/__fixtures__/hub-attestation-20261211.json", "utf8"),
) as { nonceSent: string; peerCertSha256: string; response: { document: string } };

const realDocument = new Uint8Array(Buffer.from(fixture.response.document, "base64"));
/** The hub base64-decodes the nonce string it is sent, so that is what its document carries. */
const realNonce = new Uint8Array(Buffer.from(fixture.nonceSent, "base64"));
const cose = parseCoseSign1(realDocument);
const realTimestampMs = (decodeCbor(cose.payload) as Map<string, unknown>).get(
  "timestamp",
) as number;

const real = (over: Partial<Parameters<typeof verifyEvidence>[0]> = {}) =>
  verifyEvidence({
    document: realDocument,
    nonce: realNonce,
    nowMs: realTimestampMs,
    rootSha256: AWS_NITRO_ROOT_SHA256,
    ...over,
  });

/** The real document with one payload byte changed, and the COSE envelope otherwise as received. */
function withPayload(edit: (payload: Uint8Array) => Uint8Array): Uint8Array {
  return encodeCbor([cose.protectedBytes, new Map(), edit(cose.payload.slice()), cose.signature]);
}

describe("verifyEvidence on a real hub document", () => {
  it("verifies, with the root hashing to AWS's published fingerprint", () => {
    const result = real();
    expect(result.reason).toBe("valid");
    if (result.reason !== "valid") return;
    expect(result.pcrs.pcr0).toMatch(/^[0-9a-f]{96}$/);
    // On this hub PCR1 repeats PCR0; PCR2 is its own value.
    expect(result.pcrs.pcr1).toBe(result.pcrs.pcr0);
    expect(result.pcrs.pcr2).not.toBe(result.pcrs.pcr0);
    expect(sha256Hex(result.document.cabundle[0]!)).toBe(AWS_NITRO_ROOT_SHA256);
  });

  it("binds the connection to the certificate the hub served", () => {
    const result = real();
    if (result.reason !== "valid") throw new Error("expected valid");
    const domain = JSON.parse(Buffer.from(result.document.userData!).toString()).tls.domain;
    expect(connectionBinding(result.document, fixture.peerCertSha256, domain)).toBe(
      "certificate-matches",
    );
    expect(connectionBinding(result.document, "00".repeat(32), domain)).toBe("certificate-differs");
    expect(connectionBinding(result.document, fixture.peerCertSha256, "other.example")).toBe(
      "domain-differs",
    );
    expect(connectionBinding(result.document, null, domain)).toBe("no-peer-certificate");
  });

  it("fails a flipped PCR byte on the signature", () => {
    // Inside PCR0's value, which nothing before the signature check reads.
    const at = Buffer.from(cose.payload).indexOf(Buffer.from([0x00, 0x58, 0x30])) + 3;
    const doc = withPayload((p) => {
      p[at] = p[at]! ^ 0x01;
      return p;
    });
    expect(real({ document: doc }).reason).toBe("bad-signature");
  });

  it("fails another nonce", () => {
    expect(real({ nonce: new Uint8Array(48) }).reason).toBe("nonce-mismatch");
  });

  it("fails a root that is not the pinned one", () => {
    expect(real({ rootSha256: "00".repeat(32) }).reason).toBe("untrusted-root");
  });

  it("fails a chain with a link removed", () => {
    const payload = decodeCbor(cose.payload) as Map<string, unknown>;
    const bundle = payload.get("cabundle") as Uint8Array[];
    const doc = withPayload(() => {
      const edited = new Map(payload as Map<string, never>);
      edited.set("cabundle", [bundle[0]!, bundle[2]!, bundle[3]!] as never);
      return encodeCbor(edited as never, true);
    });
    expect(real({ document: doc }).reason).toBe("broken-chain");
  });

  it("fails once the leaf certificate has expired", () => {
    expect(real({ nowMs: realTimestampMs + 4 * 3_600_000 }).reason).toBe("certificate-not-valid");
  });

  it("fails a document older than five minutes while the leaf is valid", () => {
    expect(real({ nowMs: realTimestampMs + 6 * 60_000 }).reason).toBe("stale-document");
  });

  it("fails a protected header naming another algorithm, before the signature", () => {
    const es256 = encodeCbor(new Map([[1, -7]]));
    const doc = encodeCbor([es256, new Map(), cose.payload, cose.signature]);
    expect(real({ document: doc }).reason).toBe("unsupported-algorithm");
  });

  it("fails trailing bytes and truncation as malformed", () => {
    expect(real({ document: Uint8Array.from([...realDocument, 0]) }).reason).toBe(
      "malformed-document",
    );
    expect(real({ document: realDocument.subarray(0, 100) }).reason).toBe("malformed-document");
  });
});

describe("verifyEvidence on documents signed by a test chain", () => {
  const now = Date.UTC(2026, 11, 11, 12);
  const enclave = testEnclave(now);
  const rootSha256 = sha256Hex(enclave.root.cert.raw);
  const nonce = new Uint8Array(32).fill(7);
  const check = (doc: Uint8Array) =>
    verifyEvidence({ document: doc, nonce, nowMs: now, rootSha256 });

  it("verifies a well-formed document", () => {
    expect(check(signedDocument(enclave, { nonce, timestampMs: now })).reason).toBe("valid");
  });

  it("fails a debug enclave: any of PCR0..2 all zero", () => {
    for (const zero of [0, 1, 2]) {
      const doc = signedDocument(enclave, {
        nonce,
        timestampMs: now,
        pcr: (i) => new Uint8Array(48).fill(i === zero ? 0 : 9),
      });
      expect(check(doc).reason).toBe("debug-enclave");
    }
  });

  it("fails a validly signed document under another algorithm label", () => {
    expect(check(signedDocument(enclave, { nonce, timestampMs: now, alg: -7 })).reason).toBe(
      "unsupported-algorithm",
    );
  });

  it("fails a missing nonce", () => {
    const doc = signedDocument(enclave, {
      nonce,
      timestampMs: now,
      extra: [["nonce", null]],
    });
    expect(check(doc).reason).toBe("nonce-mismatch");
  });

  it("fails a field AWS does not define", () => {
    const doc = signedDocument(enclave, { nonce, timestampMs: now, extra: [["extra", "x"]] });
    expect(check(doc).reason).toBe("malformed-document");
  });

  it("fails the test chain against the real pin", () => {
    const doc = signedDocument(enclave, { nonce, timestampMs: now });
    expect(
      verifyEvidence({ document: doc, nonce, nowMs: now, rootSha256: AWS_NITRO_ROOT_SHA256 })
        .reason,
    ).toBe("untrusted-root");
  });

  it("reads no binding from user_data that is not a TLS binding", () => {
    const doc = signedDocument(enclave, {
      nonce,
      timestampMs: now,
      userData: Uint8Array.from(Buffer.from('{"tls":{"mode":"none"}}')),
    });
    const result = check(doc);
    if (result.reason !== "valid") throw new Error("expected valid");
    expect(connectionBinding(result.document, "ab".repeat(32), "hub.example")).toBe("no-binding");
  });
});
