import { randomBytes } from "node:crypto";
import { ATTESTATION_INTERVAL_SECONDS, type ConnectionReason, type EvidenceReason } from "@/domain";
import { type Transport, fetchAttestation, httpsTransport } from "./fetch";
import type { AttestationStore, CheckRecord } from "./store";
import { AWS_NITRO_ROOT_SHA256, connectionBinding, sha256Hex, verifyEvidence } from "./verify";

/**
 * Checks the hub's enclave every ten minutes and stores each result. The primary's only: the
 * checks are history, and two primaries would double them. One request per check, bounded by a
 * timeout, with nothing about any reader in it — the body is a fresh random nonce.
 *
 * A check that cannot finish (a database error) is logged and the next one runs on schedule;
 * a hub that does not answer is a result, stored like any other.
 */

export interface AttestationTrackerOptions {
  /** The hub's URL (`ZERO_INDEXER_HUB_URL`); its `/attestation` is asked. */
  endpoint: string;
  store: AttestationStore;
  log: (message: string) => void;
  transport?: Transport;
  now?: () => number;
  nonce?: () => Uint8Array;
  rootSha256?: string;
  timeoutMs?: number;
}

const FIRST_CHECK_DELAY_MS = 30_000;
const DEFAULT_TIMEOUT_MS = 15_000;

export class AttestationTracker {
  private readonly url: URL;
  private running = false;

  constructor(private readonly opts: AttestationTrackerOptions) {
    this.url = new URL(`${opts.endpoint.replace(/\/+$/, "")}/attestation`);
  }

  start(): void {
    const tick = () => {
      // One check at a time: a slow hub must not stack them.
      if (this.running) return;
      this.running = true;
      void this.checkOnce()
        .catch((error: unknown) => this.opts.log(`attestation check not stored: ${String(error)}`))
        .finally(() => {
          this.running = false;
        });
    };
    setTimeout(tick, FIRST_CHECK_DELAY_MS).unref();
    setInterval(tick, ATTESTATION_INTERVAL_SECONDS * 1000).unref();
  }

  /** One check, stored. Returns what was stored, for tests. */
  async checkOnce(): Promise<CheckRecord> {
    const now = this.opts.now ?? Date.now;
    const nonce = (this.opts.nonce ?? (() => new Uint8Array(randomBytes(32))))();
    const nonceBase64 = Buffer.from(nonce).toString("base64");
    const checkedAt = Math.floor(now() / 1000);
    const fetched = await fetchAttestation(
      this.url,
      nonceBase64,
      this.opts.transport ?? httpsTransport,
      this.opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    const record: CheckRecord = {
      endpoint: this.opts.endpoint,
      checkedAt,
      evidence: fetched.ok ? "valid" : fetched.reason,
      connection: "evidence-not-verified",
      release: "no-reproduced-measurement",
      pcr0: null,
      documentSha256: null,
      tlsCertSha256: fetched.peerCertSha256,
      documentTimestamp: null,
      claimedCommit: fetched.ok ? fetched.claimedCommit : null,
      nonce: nonceBase64,
      document: null,
    };
    if (fetched.ok) {
      record.document = fetched.document;
      record.documentSha256 = sha256Hex(fetched.document);
      const evidence = verifyEvidence({
        document: fetched.document,
        nonce,
        nowMs: now(),
        rootSha256: this.opts.rootSha256 ?? AWS_NITRO_ROOT_SHA256,
      });
      record.evidence = evidence.reason satisfies EvidenceReason;
      if (evidence.reason === "valid") {
        record.pcr0 = evidence.pcr0;
        record.documentTimestamp = Math.floor(evidence.document.timestampMs / 1000);
        record.connection = connectionBinding(
          evidence.document,
          fetched.peerCertSha256,
          this.url.hostname,
        ) satisfies ConnectionReason;
      }
    }
    await this.opts.store.record(record);
    if (record.evidence !== "valid") this.opts.log(`attestation check: ${record.evidence}`);
    return record;
  }
}
