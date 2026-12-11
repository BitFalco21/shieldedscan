import type { EnclaveAttestationReport } from "@/domain";
import { TIP_TIME } from "./ids";

/**
 * The hub enclave's attestation record, shaped like the real hub's: its measurement and
 * certificate hashes are the ones a check on 2026-12-11 read, the times sit at the fixture tip.
 * One measurement change, so the page's "changed once" wording renders in previews.
 */
const CHECKED_AT = TIP_TIME - 240;

export function getEnclaveAttestations(): EnclaveAttestationReport {
  return {
    endpoint: "https://hub.zcash.caution.co",
    state: "checked",
    intervalSeconds: 600,
    staleAfterSeconds: 1_800,
    latest: {
      checkedAt: CHECKED_AT,
      evidence: { status: "verified", reason: "valid" },
      connection: { status: "bound", reason: "certificate-matches" },
      release: { status: "not-checked", reason: "no-reproduced-measurement" },
      pcr0: "5931e7e2d758ce832e2fbd369289ae58e69bb95c6db63dafd137ddea1f7fb231a5c79b70154a667dbe56b6721856d6b7",
      documentSha256: "58a370f9aa91d429e00b9c99dde47286baaa86d5c4ee3a481063ae49820eac74",
      tlsCertSha256: "f9694c3936b656c3fc01daf33b7c421303cda560ab8402b49c06def0efa77285",
      documentTimestamp: CHECKED_AT + 1,
      claimedCommit: "717f6848f5a4403f6fb7255580b9368e80a77fdc",
      documentAvailable: true,
    },
    lastVerifiedAt: CHECKED_AT,
    measurement: {
      pcr0: "5931e7e2d758ce832e2fbd369289ae58e69bb95c6db63dafd137ddea1f7fb231a5c79b70154a667dbe56b6721856d6b7",
      unchangedSince: CHECKED_AT - 3 * 86_400,
      changes: 1,
      recordingSince: CHECKED_AT - 9 * 86_400,
    },
    last24h: { checks: 144, verified: 143 },
    asOf: TIP_TIME,
  };
}
