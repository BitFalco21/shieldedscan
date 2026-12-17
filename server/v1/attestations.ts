import { Hono } from "hono";
import {
  AWS_NITRO_ROOT_SHA256,
  EVIDENCE_REASON_STATUS,
  attestationHeadline,
  isAttestationStale,
  releaseVerdict,
  reproducedRelease,
  type EnclaveAttestationReport,
} from "@/domain";
import { MAINNET_SITE_URL } from "@/lib/network";
import type { AttestationReader } from "../attestation/routes";
import { errorBody, routeGroupErrors, setCache } from "./http";
import { rejectUnknown } from "./params";

/**
 * `/v1/network/attestations`: whether the zero-indexer hub answers from a real AWS Nitro enclave,
 * as this explorer's own checks found it, every ten minutes. The same reader as the
 * `/network/attestations` tab, so the API and the page cannot disagree.
 *
 * Three verdicts, each a status with a reason, never a boolean: evidence (signature, chain to the
 * pinned AWS root, our nonce, freshness, not debug), connection (the document names the TLS
 * certificate we were served) and release (matched only against a measurement we rebuilt from source
 * ourselves, `enclave-releases.ts`). `status` sums them up. Once the
 * newest check is stale, its verdicts are withheld: they speak for then.
 *
 * `/v1/network/attestations/document` is the newest raw document with the nonce we sent and what
 * our check found, as a file, so anyone can verify it themselves.
 */
export const V1_ATTESTATIONS_PATH = "/v1/network/attestations";
export const V1_ATTESTATION_DOCUMENT_PATH = "/v1/network/attestations/document";
export const V1_ATTESTATIONS_PATHS = [V1_ATTESTATIONS_PATH, V1_ATTESTATION_DOCUMENT_PATH] as const;

const NOTES = [
  "evidence valid: signed by a key chaining to AWS's Nitro root (pinned by SHA-256), carrying our random nonce, at most five minutes old, not in debug mode.",
  "connection proves only that the certificate we were served is the one the enclave names; the operator controls DNS. enclave-unbound: the document named no certificate we could compare.",
  "release matched: we rebuilt the enclave image ourselves and got this exact PCR0, PCR1 and PCR2; the program in it is byte for byte our own build of rebuiltRelease from its public source. It shows which code runs, not that the code has no bugs. Any other measurement is not-checked. claimedCommit is the endpoint's unsigned manifest; no verdict rests on it.",
  "changes counts verified checks whose PCR0, PCR1 or PCR2 differed from the one before.",
  "stale: the newest check is older than staleAfterSeconds, so its verdicts are withheld.",
];

/** The wire shape, built field by field so a domain rename cannot reach strangers. */
export function attestationBody(r: EnclaveAttestationReport) {
  const latest = r.latest;
  const m = r.measurement;
  const stale = isAttestationStale(r);
  const rebuilt = stale ? null : reproducedRelease(latest?.pcrs ?? null);
  const data = {
    endpoint: r.endpoint,
    status: attestationHeadline(r),
    stale,
    checkedAt: latest?.checkedAt ?? null,
    evidence: latest && !stale ? { ...latest.evidence } : null,
    connection: latest && !stale ? { ...latest.connection } : null,
    release: latest && !stale ? { ...releaseVerdict(latest.pcrs) } : null,
    rebuiltRelease: rebuilt
      ? {
          version: rebuilt.version,
          sourceUrl: rebuilt.sourceUrl,
          sourceCommit: rebuilt.sourceCommit,
          deployedCommit: rebuilt.deployedCommit,
          difference: rebuilt.difference,
          rebuiltOn: rebuilt.rebuiltOn,
          evidenceUrl: rebuilt.evidenceUrl,
        }
      : null,
    measurement: {
      pcr0: m?.pcrs.pcr0 ?? null,
      pcr1: m?.pcrs.pcr1 ?? null,
      pcr2: m?.pcrs.pcr2 ?? null,
      pcr1EqualsPcr0: m ? m.pcrs.pcr1 === m.pcrs.pcr0 : null,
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
  // Nothing checked here is permanent; anything else null is ours to measure next time, except a
  // verdict withheld for its age.
  const reason = r.state === "off" ? "nonexistent" : "unmeasured";
  const unknowns: Record<string, string> = {};
  const scan = (obj: Record<string, unknown>, prefix: string) => {
    for (const [k, v] of Object.entries(obj)) {
      if (v === null) unknowns[`${prefix}${k}`] = reason;
    }
  };
  scan(data, "data.");
  scan(data.measurement, "data.measurement.");
  if (stale) {
    unknowns["data.evidence"] = "stale";
    unknowns["data.connection"] = "stale";
    unknowns["data.release"] = "stale";
    unknowns["data.rebuiltRelease"] = "stale";
  }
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
    setCache(c, "attestation");
    return c.json(attestationBody(report));
  });
  app.get(V1_ATTESTATION_DOCUMENT_PATH, async (c) => {
    rejectUnknown(c.req.query(), []);
    const doc = await reader.latestDocument();
    if (doc === null) {
      setCache(c, "rejection");
      return c.json(errorBody(c, "not_found", "no attestation document is held yet"), 404);
    }
    setCache(c, "attestation");
    c.header(
      "Content-Disposition",
      `attachment; filename="enclave-attestation-${doc.checkedAt}.json"`,
    );
    return c.json({
      endpoint: reader.endpoint,
      checkedAt: doc.checkedAt,
      // What our check found for this document, and whether it is the newest check's: a failed or
      // older document is served so it can be examined, never as the enclave's current state.
      evidence: { status: EVIDENCE_REASON_STATUS[doc.evidence], reason: doc.evidence },
      newestCheck: doc.newest,
      nonce: doc.nonce,
      tlsCertSha256: doc.tlsCertSha256,
      rootSha256: AWS_NITRO_ROOT_SHA256,
      document: doc.document.toString("base64"),
      notes: [
        "document is the COSE_Sign1 attestation exactly as the endpoint returned it to the check at checkedAt, base64.",
        "evidence is what that check found; newestCheck false means a newer check returned no document.",
        "nonce is the base64 string we sent; the document's nonce field carries its decoded bytes.",
      ],
    });
  });
  return app;
}
