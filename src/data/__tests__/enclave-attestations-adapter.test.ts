import { afterEach, describe, expect, it, vi } from "vitest";
import { resetApiBreaker } from "../api-request";
import { createChainApiSource } from "../chain-api-source";
import { fixtureDataSource } from "../fixture-source";

/** The hub-attestation read at the adapter boundary: the fixture passes, a skewed shape throws. */

const config = { baseUrl: "https://api.example", token: "tkn" };
const report = await fixtureDataSource.getEnclaveAttestations();

function answering(body: unknown) {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as unknown as Response);
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetApiBreaker();
});

describe("getEnclaveAttestations", () => {
  it("returns the fixture-shaped report unchanged", async () => {
    vi.stubGlobal("fetch", answering(report));
    expect(await createChainApiSource(config).getEnclaveAttestations()).toEqual(report);
  });

  it.each([
    [
      "a status that does not belong to its reason",
      {
        ...report,
        latest: { ...report.latest!, evidence: { status: "failed", reason: "valid" } },
      },
    ],
    [
      "a reason it does not know",
      {
        ...report,
        latest: { ...report.latest!, connection: { status: "bound", reason: "probably" } },
      },
    ],
    [
      "a measurement on unverified evidence",
      {
        ...report,
        latest: { ...report.latest!, evidence: { status: "failed", reason: "bad-signature" } },
      },
    ],
    ["a checked report with no check", { ...report, latest: null }],
    [
      "a PCR that is not 48 bytes",
      {
        ...report,
        measurement: { ...report.measurement!, pcrs: { ...report.measurement!.pcrs, pcr2: "ab" } },
      },
    ],
  ])("rejects %s", async (_label, body) => {
    vi.stubGlobal("fetch", answering(body));
    await expect(createChainApiSource(config).getEnclaveAttestations()).rejects.toThrow(
      /unrecognised enclave attestations/,
    );
  });
});
