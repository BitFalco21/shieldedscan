import type { EnclaveAttestationReport } from "@/domain";

/**
 * The hub enclave's attestation record, shaped like the real hub's: its measurement and
 * certificate hashes are the ones a check on 2026-12-11 read. One measurement change, so the page's
 * "changed once" wording renders in previews.
 *
 * Its times sit four minutes before `asOf`, the wall clock by default, unlike the chain fixtures:
 * the page judges a check's age against the reader's clock, so a fixed date would make every
 * preview read stale.
 */
/** As the real document reads them: PCR1 equal to PCR0. */
const PCRS = {
  pcr0: "5931e7e2d758ce832e2fbd369289ae58e69bb95c6db63dafd137ddea1f7fb231a5c79b70154a667dbe56b6721856d6b7",
  pcr1: "5931e7e2d758ce832e2fbd369289ae58e69bb95c6db63dafd137ddea1f7fb231a5c79b70154a667dbe56b6721856d6b7",
  pcr2: "21b9efbc184807662e966d34f390821309eeac6802309798826296bf3e8bec7c10edb30948c90ba67310f7b964fc500a",
};

export function getEnclaveAttestations(
  asOf: number = Math.floor(Date.now() / 1000),
): EnclaveAttestationReport {
  const CHECKED_AT = asOf - 240;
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
      pcrs: PCRS,
      documentSha256: "58a370f9aa91d429e00b9c99dde47286baaa86d5c4ee3a481063ae49820eac74",
      tlsCertSha256: "f9694c3936b656c3fc01daf33b7c421303cda560ab8402b49c06def0efa77285",
      documentTimestamp: CHECKED_AT + 1,
      claimedCommit: "717f6848f5a4403f6fb7255580b9368e80a77fdc",
      documentAvailable: true,
    },
    lastVerifiedAt: CHECKED_AT,
    measurement: {
      pcrs: PCRS,
      unchangedSince: CHECKED_AT - 3 * 86_400,
      changes: 1,
      recordingSince: CHECKED_AT - 9 * 86_400,
    },
    last24h: { checks: 144, verified: 143 },
    asOf,
  };
}
