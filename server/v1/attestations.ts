import { Hono } from "hono";
import { attestationHeadline, isAttestationStale, type EnclaveAttestationReport } from "@/domain";
import { MAINNET_SITE_URL } from "@/lib/network";
import type { AttestationReader } from "../attestation/routes";
import { AWS_NITRO_ROOT_SHA256 } from "../attestation/verify";
import { errorBody, routeGroupErrors, setCache } from "./http";
import { rejectUnknown } from "./params";

/**
 * `/v1/network/attestations`: whether the zero-indexer hub answers from a real AWS Nitro enclave,
 * as this explorer's own checks found it, every ten minutes. The same reader as the
 * `/network/attestations` tab, so the API and the page cannot disagree.
 *
 * Three verdicts, each a status with a reason, never a boolean: evidence (signature, chain to the
 * pinned AWS root, our nonce, freshness, not debug), connection (the document names the TLS
 * certificate we were served) and release (not checked: no reproduced measurement exists yet).
 * `status` sums them up and is never a plain "verified" while the release is unchecked.
 *
 * `/v1/network/attestations/document` is the newest raw document with the nonce we sent, as a
 * file, so anyone can verify it themselves.
 */
export const V1_ATTESTATIONS_PATH = "/v1/network/attestations";
export const V1_ATTESTATION_DOCUMENT_PATH = "/v1/network/attestations/document";
export const V1_ATTESTATIONS_PATHS = [V1_ATTESTATIONS_PATH, V1_ATTESTATION_DOCUMENT_PATH] as const;

const NOTES = [
  "evidence is the enclave's own signed document: valid means signed by a key that chains to AWS's Nitro root (pinned by its SHA-256), carrying the random nonce we sent, at most five minutes old, and from an enclave not in debug mode.",
  "connection proves only that the certificate we were served on that request is the one the enclave names; the operator controls DNS, so another reader's connection may reach another server.",
  "release is not checked: no measurement reproduced from a named release exists to compare PCR0 with. claimedCommit is what the endpoint's unsigned manifest says, never compared with anything.",
  "pcr0 is the one measurement: PCR1 equals it, and PCR2 is a constant shared with other enclaves of the same platform.",
  "A check older than staleAfterSeconds no longer speaks for the enclave: status is stale.",
];

/** The wire shape, built field by field so a domain rename cannot reach strangers. */
export function attestationBody(r: EnclaveAttestationReport) {
  const latest = r.latest;
  const m = r.measurement;
  const data = {
    endpoint: r.endpoint,
    status: attestationHeadline(r),
    stale: isAttestationStale(r),
    checkedAt: latest?.checkedAt ?? null,
    evidence: latest ? { ...latest.evidence } : null,
    connection: latest ? { ...latest.connection } : null,
    release: latest ? { ...latest.release } : null,
    measurement: {
      pcr0: m?.pcr0 ?? null,
      unchangedSince: m?.unchangedSince ?? null,
      changes: m?.changes ?? null,
      recordingSince: m?.recordingSince ?? null,
    },
    lastVerifiedAt: r.lastVerifiedAt,
    documentTimestamp: latest?.documentTimestamp ?? null,
    documentSha256: latest?.documentSha256 ?? null,
    tlsCertSha256: latest?.tlsCertSha256 ?? null,
    claimedCommit: latest?.claimedCommit ?? null,
    documentUrl: latest?.documentAvailable ? V1_ATTESTATION_DOCUMENT_PATH : null,
    rootSha256: AWS_NITRO_ROOT_SHA256,
    last24h: { ...r.last24h },
    intervalSeconds: r.intervalSeconds,
    staleAfterSeconds: r.staleAfterSeconds,
  };
  // Nothing checked here is permanent; anything else null is ours to measure next time.
  const reason = r.state === "off" ? "nonexistent" : "unmeasured";
  const unknowns: Record<string, string> = {};
  const scan = (obj: Record<string, unknown>, prefix: string) => {
    for (const [k, v] of Object.entries(obj)) {
      if (v === null) unknowns[`${prefix}${k}`] = reason;
    }
  };
  scan(data, "data.");
  scan(data.measurement, "data.measurement.");
  return {
    source: { name: "ShieldedScan", url: `${MAINNET_SITE_URL}/network/attestations` },
    data,
    unknowns,
    notes: NOTES,
    asOf: r.asOf,
  };
}

export function v1AttestationRoutes(reader: AttestationReader): Hono {
  const app = new Hono();
  app.onError(routeGroupErrors("the attestation record could not be read just now; retry shortly"));
  app.get(V1_ATTESTATIONS_PATH, async (c) => {
    rejectUnknown(c.req.query(), []);
    const report = await reader.report();
    setCache(c, "nodes");
    return c.json(attestationBody(report));
  });
  app.get(V1_ATTESTATION_DOCUMENT_PATH, async (c) => {
    rejectUnknown(c.req.query(), []);
    const doc = await reader.latestDocument();
    if (doc === null) {
      setCache(c, "rejection");
      return c.json(errorBody(c, "not_found", "no attestation document is held yet"), 404);
    }
    setCache(c, "nodes");
    c.header(
      "Content-Disposition",
      `attachment; filename="enclave-attestation-${doc.checkedAt}.json"`,
    );
    return c.json({
      endpoint: reader.endpoint,
      checkedAt: doc.checkedAt,
      nonce: doc.nonce,
      tlsCertSha256: doc.tlsCertSha256,
      rootSha256: AWS_NITRO_ROOT_SHA256,
      document: doc.document.toString("base64"),
      notes: [
        "document is the COSE_Sign1 attestation exactly as the endpoint returned it, base64.",
        "nonce is the base64 string we sent; the document's nonce field carries its base64-decoded bytes.",
        "rootSha256 is the SHA-256 of the AWS Nitro Enclaves root certificate the chain must end in.",
      ],
    });
  });
  return app;
}
