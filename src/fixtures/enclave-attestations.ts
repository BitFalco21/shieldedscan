import type { EnclaveAttestationReport } from "@/domain";

/**
 * The hub enclave's attestation record, shaped like the real hub's: its measurement and
 * certificate hashes are the ones a check on 2026-12-17 read. One measurement change, so the page's
 * "changed once" wording renders in previews.
 *
 * Its times sit four minutes before `asOf`, the wall clock by default, unlike the chain fixtures:
 * the page judges a check's age against the reader's clock, so a fixed date would make every
 * preview read stale.
 */
/** As the real document reads them: PCR1 equal to PCR0. */
const PCRS = {
  pcr0: "217c9abe6ed3961f63f7623836449063a6ffbc138152228180d973e962ea9e203069c7e4be527638813fbecddb549582",
  pcr1: "217c9abe6ed3961f63f7623836449063a6ffbc138152228180d973e962ea9e203069c7e4be527638813fbecddb549582",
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
      release: { status: "matched", reason: "measurement-reproduced" },
      pcrs: PCRS,
      documentSha256: "6d87b12ac54ee071ee53d55b5920c81ede784fd2f7a03407840ff5b643da054e",
      tlsCertSha256: "0b8c096fb8f4d6d0ac1fdef5513b5e3c86126ff34ef134a9e0b90185d4969d43",
      documentTimestamp: CHECKED_AT + 1,
      claimedCommit: "9cb53003519c6f3f77a5bbef35bc1a4a2ed441bb",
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
