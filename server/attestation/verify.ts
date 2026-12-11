import { X509Certificate, createHash, verify as verifySignature } from "node:crypto";
import type { ConnectionReason, EvidenceReason } from "@/domain";
import { CborError } from "./cbor";
import { COSE_ALG_ES384, parseCoseSign1, sigStructure } from "./cose";
import { type NitroDocument, parseNitroDocument } from "./nitro-document";

/** The pinned root, defined beside the verdicts it decides (`domain/enclave-attestation.ts`). */
export { AWS_NITRO_ROOT_SHA256 } from "@/domain";

/** How far the document's own timestamp may be from our clock: a replayed document is older. */
export const MAX_DOCUMENT_SKEW_MS = 5 * 60_000;

/** PCR0..2 must each be set: a debug-mode enclave reports them as all zeros. */
const MEASURED_PCRS = [0, 1, 2] as const;

export interface EvidenceInput {
  /** The COSE_Sign1 bytes, as received. */
  document: Uint8Array;
  /** The nonce we sent, as bytes: the document must carry exactly these. */
  nonce: Uint8Array;
  nowMs: number;
  /** Lowercase hex; the production value is `AWS_NITRO_ROOT_SHA256`, tests pin their own. */
  rootSha256: string;
}

export type EvidenceResult =
  | { reason: "valid"; document: NitroDocument; pcrs: MeasuredPcrs }
  | { reason: Exclude<EvidenceReason, "valid" | "timeout" | "connection-error" | "http-error"> };

/** PCR0..2 as lowercase hex: the image, the kernel and boot, and the application. */
export interface MeasuredPcrs {
  pcr0: string;
  pcr1: string;
  pcr2: string;
}

export const sha256Hex = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

const toHex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

function parseCertificate(der: Uint8Array): X509Certificate | null {
  try {
    return new X509Certificate(der);
  } catch {
    return null;
  }
}

const validAt = (cert: X509Certificate, nowMs: number): boolean =>
  Date.parse(cert.validFrom) <= nowMs && nowMs <= Date.parse(cert.validTo);

/**
 * Verifies an attestation document as evidence: well-formed, signed with ES384 by a leaf that
 * chains to the pinned root, carrying our nonce, fresh, and from a non-debug enclave. The checks
 * run in that order, so a document failing several is reported by the first, and the signature is
 * checked before any field is believed.
 */
export function verifyEvidence(input: EvidenceInput): EvidenceResult {
  let cose;
  let doc: NitroDocument;
  try {
    cose = parseCoseSign1(input.document);
    if (cose.alg !== COSE_ALG_ES384) return { reason: "unsupported-algorithm" };
    doc = parseNitroDocument(cose.payload);
  } catch (error) {
    if (error instanceof CborError) return { reason: "malformed-document" };
    throw error;
  }

  const chain = [...doc.cabundle, doc.certificate].map(parseCertificate);
  if (chain.some((c) => c === null)) return { reason: "malformed-document" };
  const certs = chain as X509Certificate[];
  // The pin decides the root; the document's own claim about its root decides nothing.
  if (sha256Hex(certs[0]!.raw) !== input.rootSha256) return { reason: "untrusted-root" };
  for (let i = 1; i < certs.length; i += 1) {
    const parent = certs[i - 1]!;
    const child = certs[i]!;
    if (!parent.ca || !child.checkIssued(parent) || !child.verify(parent.publicKey)) {
      return { reason: "broken-chain" };
    }
  }
  if (!certs.every((c) => validAt(c, input.nowMs))) return { reason: "certificate-not-valid" };

  const leafKey = certs[certs.length - 1]!.publicKey;
  if (
    leafKey.asymmetricKeyType !== "ec" ||
    leafKey.asymmetricKeyDetails?.namedCurve !== "secp384r1"
  ) {
    return { reason: "unsupported-algorithm" };
  }
  const signed =
    cose.signature.length === 96 &&
    verifySignature(
      "sha384",
      sigStructure(cose.protectedBytes, cose.payload),
      { key: leafKey, dsaEncoding: "ieee-p1363" },
      cose.signature,
    );
  if (!signed) return { reason: "bad-signature" };

  if (doc.nonce === null || !Buffer.from(doc.nonce).equals(Buffer.from(input.nonce))) {
    return { reason: "nonce-mismatch" };
  }
  if (Math.abs(doc.timestampMs - input.nowMs) > MAX_DOCUMENT_SKEW_MS) {
    return { reason: "stale-document" };
  }
  for (const index of MEASURED_PCRS) {
    const pcr = doc.pcrs.get(index);
    if (pcr === undefined) return { reason: "malformed-document" };
    if (pcr.every((b) => b === 0)) return { reason: "debug-enclave" };
  }
  return {
    reason: "valid",
    document: doc,
    pcrs: {
      pcr0: toHex(doc.pcrs.get(0)!),
      pcr1: toHex(doc.pcrs.get(1)!),
      pcr2: toHex(doc.pcrs.get(2)!),
    },
  };
}

/**
 * Whether a verified document names the TLS certificate we were served on the same request. The
 * enclave signs `{"tls":{"certfp":…,"domain":…,"mode":"tls"}}` into `user_data`, `certfp` being the
 * SHA-256 of its leaf certificate; a match binds the connection we used to the attested enclave.
 */
export function connectionBinding(
  doc: NitroDocument,
  peerCertSha256: string | null,
  expectedHost: string,
): ConnectionReason {
  const binding = tlsBinding(doc.userData);
  if (binding === null) return "no-binding";
  if (peerCertSha256 === null) return "no-peer-certificate";
  if (binding.domain !== expectedHost.toLowerCase()) return "domain-differs";
  return binding.certfp === peerCertSha256 ? "certificate-matches" : "certificate-differs";
}

function tlsBinding(userData: Uint8Array | null): { certfp: string; domain: string } | null {
  if (userData === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(userData));
  } catch {
    return null;
  }
  const tls = (parsed as { tls?: unknown } | null)?.tls as Record<string, unknown> | undefined;
  if (typeof tls !== "object" || tls === null || tls.mode !== "tls") return null;
  const { certfp, domain } = tls;
  if (typeof certfp !== "string" || !/^[0-9a-fA-F]{64}$/.test(certfp)) return null;
  if (typeof domain !== "string" || domain.length > 253) return null;
  return { certfp: certfp.toLowerCase(), domain: domain.toLowerCase() };
}
