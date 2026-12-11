import { Hono } from "hono";
import type { EnclaveAttestationReport } from "@/domain";
import { Cached } from "../cached";
import type { AttestationStore, StoredDocument } from "./store";

/** The private route the `/network/attestations` tab reads. */
export const ATTESTATIONS_PATH = "/chain/network/attestations";

/** Reports are read again at most this often; a check lands every ten minutes. */
const REPORT_TTL_MS = 30_000;

/**
 * One cached reader for a process: the private route and `/v1` share it, so the site and the
 * public API cannot state two answers for one moment. `endpoint` is the hub this deployment
 * checks, null when it checks none.
 */
export function attestationReader(store: AttestationStore, endpoint: string | null) {
  const memo = new Cached<EnclaveAttestationReport>(REPORT_TTL_MS);
  // Same window: a ~9 KB document read once per window, however many readers download it.
  const document = new Cached<StoredDocument | null>(REPORT_TTL_MS);
  return {
    endpoint,
    report: () => memo.get(() => store.report(endpoint, Math.floor(Date.now() / 1000))),
    latestDocument: () =>
      endpoint === null
        ? Promise.resolve(null)
        : document.get(() => store.latestDocument(endpoint)),
  };
}

export type AttestationReader = ReturnType<typeof attestationReader>;

export function attestationRoutes(reader: AttestationReader): Hono {
  const app = new Hono();
  app.get(ATTESTATIONS_PATH, async (c) => {
    try {
      return c.json(await reader.report());
    } catch {
      // An outage, never an absence: the page says the record could not be read.
      return c.json({ error: "attestation record unavailable" }, 503);
    }
  });
  return app;
}
