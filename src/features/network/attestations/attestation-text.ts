import {
  reproducedRelease,
  type AttestationHeadline,
  type ConnectionReason,
  type EnclaveCheck,
  type EvidenceReason,
  type ReproducedRelease,
} from "@/domain";
import type { BadgeTone } from "@/components/Badge";
import { formatDateLong } from "@/lib/format";

/**
 * The words the attestations tab uses for each verdict. One table per question, so a reason the
 * domain adds is a compile error here until it has a sentence.
 */

/** The card's headline. Green only for `code-matched`, when all three verdicts hold. */
export const HEADLINE_TEXT: Record<AttestationHeadline, string> = {
  "code-matched": "A real AWS Nitro enclave, running the public code we rebuilt.",
  "enclave-verified": "A real AWS Nitro enclave. Its code is not checked.",
  "connection-mismatch": "A real AWS Nitro enclave, but our connection was not the one it names.",
  "enclave-unbound": "A real AWS Nitro enclave, but our connection could not be tied to it.",
  failed: "The hub’s attestation did not verify.",
  unreachable: "The hub did not answer our last check.",
  stale: "Not checked recently: our newest check is too old to count.",
  "never-checked": "Not checked yet.",
  off: "This deployment checks no enclave.",
};

export const HEADLINE_TONE: Record<AttestationHeadline, "good" | "plain" | "warn" | "quiet"> = {
  "code-matched": "good",
  "enclave-verified": "plain",
  "connection-mismatch": "warn",
  "enclave-unbound": "plain",
  failed: "warn",
  unreachable: "warn",
  stale: "quiet",
  "never-checked": "quiet",
  off: "quiet",
};

export const EVIDENCE_TEXT: Record<EvidenceReason, string> = {
  valid: "Signed by a non-debug AWS Nitro enclave, chained to AWS’s root, with our fresh nonce.",
  timeout: "The hub did not answer in time.",
  "connection-error": "The hub could not be reached.",
  "http-error": "The hub answered with an error.",
  "malformed-response": "The answer was not an attestation.",
  "malformed-document": "The document is not a well-formed Nitro attestation.",
  "unsupported-algorithm": "The document is not signed the way a Nitro enclave signs.",
  "untrusted-root": "The certificate chain does not end in AWS’s Nitro root.",
  "broken-chain": "A link in the certificate chain does not verify.",
  "certificate-not-valid": "A certificate in the chain is expired or not yet valid.",
  "bad-signature": "The signature does not verify.",
  "nonce-mismatch": "The document does not carry the nonce we sent: it may be a replay.",
  "stale-document": "The document's own time is more than five minutes from ours.",
  "debug-enclave": "The enclave runs in debug mode, which the host can inspect.",
};

export const CONNECTION_TEXT: Record<ConnectionReason, string> = {
  "certificate-matches": "The TLS certificate we were served is the one the enclave names.",
  "certificate-differs":
    "We were served a different TLS certificate than the one the enclave names.",
  "domain-differs": "The enclave names another domain.",
  "evidence-not-verified": "Not checked: the evidence did not verify.",
  "no-binding": "Not checked: the document names no TLS certificate.",
  "no-peer-certificate": "Not checked: we could not read the certificate we were served.",
};

/** One caveat per row, shown whatever the status. */
export const CONNECTION_CAVEAT =
  "It proves our connection only: the operator controls DNS, so another reader may reach a different server.";
export const RELEASE_UNCHECKED_TEXT =
  "Not checked: we have not rebuilt this version ourselves to compare its measurement.";
export const RELEASE_NO_MEASUREMENT_TEXT =
  "Not checked: this check gave no verified measurement to compare.";
export const RELEASE_CAVEAT = "It shows which code runs, not that the code has no bugs.";

/**
 * Two facts, stated apart: the image's measurement, and the program inside it. The measurement
 * cannot come from the public repository alone, since the image also holds the operator's manifest.
 */
export const releaseText = (r: ReproducedRelease): string =>
  `We rebuilt this enclave image ourselves on ${formatDateLong(
    Date.parse(`${r.rebuiltOn}T00:00:00Z`) / 1000,
  )} and got this exact measurement. The program in it is byte for byte our own build of ${r.version} from its public source.`;

const EVIDENCE_LABEL = { verified: "verified", failed: "failed", unreachable: "unreachable" };
const CONNECTION_LABEL = { bound: "bound", mismatch: "mismatch", "not-checked": "not checked" };

/**
 * A good result shows a step back from the accent while the code is not checked: the enclave is
 * real and our connection reaches it, but what it runs has not been rebuilt and compared.
 */
const goodTone = (check: EnclaveCheck): BadgeTone =>
  reproducedRelease(check.pcrs) ? "accent" : "dim";

export function releaseBadge(
  check: EnclaveCheck,
  stale: boolean,
): { label: string; tone: BadgeTone } {
  if (!reproducedRelease(check.pcrs)) return { label: "not checked", tone: "neutral" };
  return { label: "matched", tone: stale ? "faint" : "accent" };
}

/** A row's badge. A stale check speaks for nothing now, so it is never green. */
export function evidenceBadge(
  check: EnclaveCheck,
  stale: boolean,
): { label: string; tone: BadgeTone } {
  const status = check.evidence.status;
  return {
    label: EVIDENCE_LABEL[status],
    tone: stale ? "faint" : status === "verified" ? goodTone(check) : "warn",
  };
}

export function connectionBadge(
  check: EnclaveCheck,
  stale: boolean,
): { label: string; tone: BadgeTone } {
  const status = check.connection.status;
  return {
    label: CONNECTION_LABEL[status],
    tone: stale
      ? "faint"
      : status === "bound"
        ? goodTone(check)
        : status === "mismatch"
          ? "warn"
          : "neutral",
  };
}

/** Over PCR0..2 together: "unchanged since …; changed N times since …". */
export function changeText(changes: number, since: string, recording: string): string {
  if (changes === 0) return `PCR0–2 unchanged since we began checking on ${recording}.`;
  const times = changes === 1 ? "once" : `${changes} times`;
  return `PCR0–2 unchanged since ${since}; changed ${times} since ${recording}.`;
}
