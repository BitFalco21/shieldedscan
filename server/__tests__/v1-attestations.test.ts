import { describe, expect, it } from "vitest";
import type { EnclaveAttestationReport } from "@/domain";
import { getEnclaveAttestations } from "@/fixtures";
import { attestationRoutes, type AttestationReader } from "../attestation/routes";
import { v1AttestationRoutes } from "../v1/attestations";

const HUB = "https://hub.example";

function reader(
  report: EnclaveAttestationReport,
  document: Buffer | null = null,
): AttestationReader {
  return {
    endpoint: report.endpoint,
    report: async () => report,
    latestDocument: async () =>
      document === null
        ? null
        : {
            checkedAt: 1_800_000_000,
            evidence: "valid" as const,
            newest: true,
            nonce: "bm9uY2U=",
            tlsCertSha256: null,
            document,
          },
  };
}

const checked = getEnclaveAttestations();

describe("/v1/network/attestations", () => {
  it("states three verdicts, and the release we rebuilt behind a match", async () => {
    const res = await v1AttestationRoutes(reader(checked)).request("/v1/network/attestations");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toMatchObject({
      status: "code-matched",
      stale: false,
      evidence: { status: "verified", reason: "valid" },
      connection: { status: "bound", reason: "certificate-matches" },
      release: { status: "matched", reason: "measurement-reproduced" },
      rebuiltRelease: {
        version: "v0.3.0",
        rebuiltOn: "2026-12-17",
        evidenceUrl: expect.stringContaining("/docs/hub-rebuilds/v0.3.0"),
      },
      measurement: {
        pcr0: checked.measurement!.pcrs.pcr0,
        pcr1: checked.measurement!.pcrs.pcr1,
        pcr2: checked.measurement!.pcrs.pcr2,
        pcr1EqualsPcr0: true,
        changes: 1,
      },
      documentUrl: "/v1/network/attestations/document",
    });
    expect(body.unknowns).toEqual({});
  });

  it("reads not-checked, with no release named, for a measurement we have not rebuilt", async () => {
    const pcrs = { ...checked.latest!.pcrs!, pcr0: "cd".repeat(48) };
    // Even if a stored verdict said otherwise: it is the measurement that decides.
    const moved = { ...checked, latest: { ...checked.latest!, pcrs } };
    const body = await (
      await v1AttestationRoutes(reader(moved)).request("/v1/network/attestations")
    ).json();
    expect(body.data).toMatchObject({
      status: "enclave-verified",
      release: { status: "not-checked", reason: "no-reproduced-measurement" },
      rebuiltRelease: null,
    });
    expect(body.unknowns["data.rebuiltRelease"]).toBe("unmeasured");
  });

  it("reads stale once the newest check is older than half an hour", async () => {
    const old = { ...checked, asOf: checked.latest!.checkedAt + 1_801 };
    const body = await (
      await v1AttestationRoutes(reader(old)).request("/v1/network/attestations")
    ).json();
    expect(body.data).toMatchObject({
      status: "stale",
      stale: true,
      evidence: null,
      connection: null,
      release: null,
      rebuiltRelease: null,
    });
    expect(body.unknowns).toMatchObject({
      "data.evidence": "stale",
      "data.connection": "stale",
      "data.release": "stale",
      "data.rebuiltRelease": "stale",
    });
  });

  it("emits every key when nothing is checked, with the reason beside each null", async () => {
    const off: EnclaveAttestationReport = {
      endpoint: null,
      state: "off",
      intervalSeconds: 600,
      staleAfterSeconds: 1_800,
      latest: null,
      lastVerifiedAt: null,
      measurement: null,
      last24h: { checks: 0, verified: 0 },
      asOf: 1_800_000_000,
    };
    const body = await (
      await v1AttestationRoutes(reader(off)).request("/v1/network/attestations")
    ).json();
    expect(body.data.status).toBe("off");
    expect(body.data).toHaveProperty("evidence", null);
    expect(body.data.measurement).toEqual({
      pcr0: null,
      pcr1: null,
      pcr2: null,
      pcr1EqualsPcr0: null,
      unchangedSince: null,
      changes: null,
      recordingSince: null,
    });
    expect(body.unknowns["data.evidence"]).toBe("nonexistent");
    expect(body.unknowns["data.measurement.pcr0"]).toBe("nonexistent");
    const never = { ...off, endpoint: HUB, state: "never-checked" as const };
    const b2 = await (
      await v1AttestationRoutes(reader(never)).request("/v1/network/attestations")
    ).json();
    expect(b2.data.status).toBe("never-checked");
    expect(b2.unknowns["data.evidence"]).toBe("unmeasured");
  });

  it("reads enclave-unbound when verified evidence names no certificate to compare", async () => {
    const unbound = {
      ...checked,
      latest: {
        ...checked.latest!,
        connection: { status: "not-checked" as const, reason: "no-binding" as const },
      },
    };
    const body = await (
      await v1AttestationRoutes(reader(unbound)).request("/v1/network/attestations")
    ).json();
    expect(body.data.status).toBe("enclave-unbound");
  });

  it("refuses an unknown parameter", async () => {
    const res = await v1AttestationRoutes(reader(checked)).request("/v1/network/attestations?x=1");
    expect(res.status).toBe(400);
  });

  it("serves the newest document as a file, and 404s when none is held", async () => {
    const doc = Buffer.from([0x84, 0x44]);
    const res = await v1AttestationRoutes(reader(checked, doc)).request(
      "/v1/network/attestations/document",
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("attachment");
    const body = await res.json();
    expect(body).toMatchObject({
      document: doc.toString("base64"),
      nonce: "bm9uY2U=",
      checkedAt: 1_800_000_000,
      evidence: { status: "verified", reason: "valid" },
      newestCheck: true,
    });
    const none = await v1AttestationRoutes(reader(checked)).request(
      "/v1/network/attestations/document",
    );
    expect(none.status).toBe(404);
  });

  it("answers an unreadable record as an outage, never an absence", async () => {
    const broken: AttestationReader = {
      endpoint: HUB,
      report: () => Promise.reject(new Error("db down")),
      latestDocument: () => Promise.reject(new Error("db down")),
    };
    expect((await v1AttestationRoutes(broken).request("/v1/network/attestations")).status).toBe(
      503,
    );
    expect((await attestationRoutes(broken).request("/chain/network/attestations")).status).toBe(
      503,
    );
  });
});

describe("/chain/network/attestations", () => {
  it("serves the domain report verbatim", async () => {
    const res = await attestationRoutes(reader(checked)).request("/chain/network/attestations");
    expect(await res.json()).toEqual(checked);
  });
});
