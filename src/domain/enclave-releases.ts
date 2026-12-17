import type { EnclavePcrs } from "./enclave-attestation";

/**
 * Releases of the zero-indexer hub this project rebuilt from source itself, with the measurement
 * each build produced. The `release` verdict is a lookup here and nothing else: a measurement not in
 * this table reads "not checked", so a redeploy by the operator withdraws the match by itself.
 *
 * An entry needs all of these, done by us and never taken from a published hash:
 *  1. the program, built twice from `sourceCommit`, equals the hash the repository publishes;
 *  2. the enclave image, rebuilt from `deployedCommit`, gives `pcrs`, equal to the live hub's;
 *  3. the deployed tree, assembled again from `sourceCommit`, compared file by file. Whatever
 *     differs goes in `difference`, or null when nothing does.
 * These are steps 1 to 3 of the repository's own AUDITING.md. Steps 4 (who runs each configured
 * endpoint) and 5 (DNS) are not done, and no text here may suggest they are.
 */
export interface ReproducedRelease {
  /** The release's name in the source repository. */
  version: string;
  /** The public source repository, and the commit the release was built from. */
  sourceUrl: string;
  sourceCommit: string;
  /** The commit of the deployed tree: what the endpoint's manifest names. */
  deployedCommit: string;
  pcrs: EnclavePcrs;
  /** What the operator's published tree has that the source commit does not, and whether it is measured. */
  difference: string | null;
  /** The UTC day we rebuilt it. */
  rebuiltOn: string;
  /** The public record of that rebuild: its steps, logs and result, in docs/hub-rebuilds. */
  evidenceUrl: string;
}

export const REPRODUCED_RELEASES: readonly ReproducedRelease[] = [
  {
    version: "v0.3.0",
    sourceUrl: "https://github.com/ShieldedLabs/zero-indexer",
    sourceCommit: "15206e145c70f9e8ac7a57cd6a470ef6a037779e",
    deployedCommit: "9cb53003519c6f3f77a5bbef35bc1a4a2ed441bb",
    pcrs: {
      pcr0: "217c9abe6ed3961f63f7623836449063a6ffbc138152228180d973e962ea9e203069c7e4be527638813fbecddb549582",
      pcr1: "217c9abe6ed3961f63f7623836449063a6ffbc138152228180d973e962ea9e203069c7e4be527638813fbecddb549582",
      pcr2: "21b9efbc184807662e966d34f390821309eeac6802309798826296bf3e8bec7c10edb30948c90ba67310f7b964fc500a",
    },
    difference:
      "The operator's settings file has one extra network rule, for the indexer it used before. It changes nothing in the measured image: the host applies network rules, outside the measurement.",
    rebuiltOn: "2026-12-17",
    evidenceUrl: "https://github.com/BitFalco21/shieldedscan/tree/main/docs/hub-rebuilds/v0.3.0",
  },
];

/** The release whose rebuilt measurement equals `pcrs` in all three registers, or null. */
export function reproducedRelease(pcrs: EnclavePcrs | null): ReproducedRelease | null {
  if (pcrs === null) return null;
  return (
    REPRODUCED_RELEASES.find(
      (r) => r.pcrs.pcr0 === pcrs.pcr0 && r.pcrs.pcr1 === pcrs.pcr1 && r.pcrs.pcr2 === pcrs.pcr2,
    ) ?? null
  );
}
