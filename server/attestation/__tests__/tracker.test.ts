import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AttestationTracker } from "../tracker";
import { type Transport, TransportTimeout } from "../fetch";
import type { AttestationStore, CheckRecord } from "../store";

const fixture = JSON.parse(
  readFileSync("server/attestation/__fixtures__/hub-attestation-20261211.json", "utf8"),
) as {
  capturedAt: string;
  nonceSent: string;
  peerCertSha256: string;
  response: { document: string; manifest: unknown };
};

/** The bytes whose base64 is the nonce the fixture was asked with: hex is valid base64. */
const fixtureNonce = new Uint8Array(Buffer.from(fixture.nonceSent, "base64"));
const capturedMs = Date.parse(fixture.capturedAt);

function recordingStore(): AttestationStore & { records: CheckRecord[] } {
  const records: CheckRecord[] = [];
  return {
    records,
    record: async (c) => {
      records.push(c);
    },
    report: () => Promise.reject(new Error("unused")),
    latestDocument: () => Promise.reject(new Error("unused")),
  };
}

function tracker(transport: Transport, nonce: Uint8Array = fixtureNonce) {
  const store = recordingStore();
  const sent: string[] = [];
  const t = new AttestationTracker({
    endpoint: "https://hub.zcash.caution.co",
    store,
    log: () => undefined,
    transport: (url, body, timeoutMs) => {
      sent.push(`${url.href} ${body}`);
      return transport(url, body, timeoutMs);
    },
    now: () => capturedMs,
    nonce: () => nonce,
  });
  return { t, store, sent };
}

const answering: Transport = async () => ({
  status: 200,
  body: Buffer.from(JSON.stringify(fixture.response)),
  peerCertSha256: fixture.peerCertSha256,
});

describe("AttestationTracker", () => {
  it("asks /attestation with only a nonce, and stores a verified, bound check", async () => {
    const { t, store, sent } = tracker(answering);
    const record = await t.checkOnce();
    expect(sent).toEqual([
      `https://hub.zcash.caution.co/attestation {"nonce":"${fixture.nonceSent}"}`,
    ]);
    expect(record).toMatchObject({
      evidence: "valid",
      connection: "certificate-matches",
      release: "no-reproduced-measurement",
      tlsCertSha256: fixture.peerCertSha256,
      claimedCommit: "717f6848f5a4403f6fb7255580b9368e80a77fdc",
    });
    expect(record.pcrs?.pcr0).toMatch(/^[0-9a-f]{96}$/);
    expect(record.documentSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(store.records).toHaveLength(1);
  });

  it("reads a different served certificate as a mismatch, the evidence still verified", async () => {
    const { t } = tracker(async (...a) => ({
      ...(await answering(...a)),
      peerCertSha256: "ab".repeat(32),
    }));
    expect(await t.checkOnce()).toMatchObject({
      evidence: "valid",
      connection: "certificate-differs",
    });
  });

  it("stores a failed check with no measurement and no connection verdict", async () => {
    // A fresh nonce, which the captured document does not carry.
    const { t } = tracker(answering, new Uint8Array(32));
    expect(await t.checkOnce()).toMatchObject({
      evidence: "nonce-mismatch",
      connection: "evidence-not-verified",
      pcrs: null,
    });
  });

  it("stores an unreachable hub as a result, never as a gap", async () => {
    const timeout = tracker(() => Promise.reject(new TransportTimeout("t")));
    expect(await timeout.t.checkOnce()).toMatchObject({ evidence: "timeout", document: null });
    expect(timeout.store.records).toHaveLength(1);
    const down = tracker(() => Promise.reject(new Error("ECONNREFUSED")));
    expect((await down.t.checkOnce()).evidence).toBe("connection-error");
    const status = tracker(async () => ({
      status: 502,
      body: Buffer.alloc(0),
      peerCertSha256: null,
    }));
    expect((await status.t.checkOnce()).evidence).toBe("http-error");
    const junk = tracker(async () => ({
      status: 200,
      body: Buffer.from("<html>"),
      peerCertSha256: null,
    }));
    expect((await junk.t.checkOnce()).evidence).toBe("malformed-response");
  });

  it("keeps the manifest's commit only when it is a commit", async () => {
    const { t } = tracker(async () => ({
      status: 200,
      body: Buffer.from(
        JSON.stringify({
          document: fixture.response.document,
          manifest: { app_source: { commit: "<script>" }, run_command: "rm -rf /" },
        }),
      ),
      peerCertSha256: null,
    }));
    const record = await t.checkOnce();
    expect(record.claimedCommit).toBeNull();
    expect(JSON.stringify(record)).not.toContain("rm -rf");
  });
});
