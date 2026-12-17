import { isOneOf } from "./closed-set";
import { reproducedRelease } from "./enclave-releases";

/**
 * Whether the zero-indexer hub answers from a real AWS Nitro enclave, as this explorer checks it.
 *
 * Every ten minutes our API asks the hub for an attestation document with a fresh random nonce and
 * verifies it itself: the signature, the certificate chain to the pinned AWS root, the nonce, the
 * document's age and that the enclave is not in debug mode. Three separate questions, each with
 * its own status and reason, never folded into one boolean:
 *
 * - evidence: is the document a valid, fresh attestation from a non-debug Nitro enclave?
 * - connection: does the document name the TLS certificate we were served on that same request?
 *   That proves OUR connection only: the operator controls DNS, so another reader's may differ.
 * - release: are the measurements (PCR0..2) the ones a named release builds to? Matched only against
 *   a build we made ourselves (`enclave-releases.ts`), never on someone else's say-so, and not
 *   checked for any other measurement.
 *
 * PCR0..2 are tracked together and a change in any is a change. On this hub PCR1 has equalled
 * PCR0, which makes them one measurement shown once; that is checked per document, never assumed.
 */

/**
 * SHA-256 of the AWS Nitro Enclaves root certificate (`AWS_NitroEnclaves_Root-G1`), as AWS
 * publishes it in "Verifying the root of trust" and as the root in a real hub document hashes to.
 * Committed, never fetched: the root a document carries is trusted only when it hashes to this.
 */
export const AWS_NITRO_ROOT_SHA256 =
  "641a0321a3e244efe456463195d606317ed7cdcc3c1756e09893f3c68f79bb5b";

/** Why the evidence row reads as it does. Each reason belongs to exactly one status. */
export const EVIDENCE_REASON_STATUS = {
  valid: "verified",
  timeout: "unreachable",
  "connection-error": "unreachable",
  "http-error": "unreachable",
  "malformed-response": "failed",
  "malformed-document": "failed",
  "unsupported-algorithm": "failed",
  "untrusted-root": "failed",
  "broken-chain": "failed",
  "certificate-not-valid": "failed",
  "bad-signature": "failed",
  "nonce-mismatch": "failed",
  "stale-document": "failed",
  "debug-enclave": "failed",
} as const;

export type EvidenceReason = keyof typeof EVIDENCE_REASON_STATUS;
export type EvidenceStatus = (typeof EVIDENCE_REASON_STATUS)[EvidenceReason];
export const EVIDENCE_REASONS = Object.keys(EVIDENCE_REASON_STATUS) as EvidenceReason[];

/** Why the connection row reads as it does. */
export const CONNECTION_REASON_STATUS = {
  "certificate-matches": "bound",
  "certificate-differs": "mismatch",
  "domain-differs": "mismatch",
  "evidence-not-verified": "not-checked",
  "no-binding": "not-checked",
  "no-peer-certificate": "not-checked",
} as const;

export type ConnectionReason = keyof typeof CONNECTION_REASON_STATUS;
export type ConnectionStatus = (typeof CONNECTION_REASON_STATUS)[ConnectionReason];
export const CONNECTION_REASONS = Object.keys(CONNECTION_REASON_STATUS) as ConnectionReason[];

/** Never "mismatch": a measurement we have not rebuilt is one we cannot speak about. */
export const RELEASE_REASON_STATUS = {
  "measurement-reproduced": "matched",
  "no-reproduced-measurement": "not-checked",
} as const;

export type ReleaseReason = keyof typeof RELEASE_REASON_STATUS;
export type ReleaseStatus = (typeof RELEASE_REASON_STATUS)[ReleaseReason];
export const RELEASE_REASONS = Object.keys(RELEASE_REASON_STATUS) as ReleaseReason[];

export interface Verdict<S extends string, R extends string> {
  status: S;
  reason: R;
}

export const evidenceVerdict = (
  reason: EvidenceReason,
): Verdict<EvidenceStatus, EvidenceReason> => ({
  status: EVIDENCE_REASON_STATUS[reason],
  reason,
});

export const connectionVerdict = (
  reason: ConnectionReason,
): Verdict<ConnectionStatus, ConnectionReason> => ({
  status: CONNECTION_REASON_STATUS[reason],
  reason,
});

/**
 * Derived from the measurement wherever it is stated, never read from a stored check: the table
 * grows after the checks it speaks for, and a redeploy must withdraw a match at once.
 */
export const releaseVerdict = (pcrs: EnclavePcrs | null): Verdict<ReleaseStatus, ReleaseReason> => {
  const reason = reproducedRelease(pcrs) ? "measurement-reproduced" : "no-reproduced-measurement";
  return { status: RELEASE_REASON_STATUS[reason], reason };
};

/** How often the API checks, and when a result stops counting: three missed checks. */
export const ATTESTATION_INTERVAL_SECONDS = 600;
export const ATTESTATION_STALE_AFTER_SECONDS = 1_800;

/** PCR0..2 of one verified document, lowercase hex (48 bytes each). */
export interface EnclavePcrs {
  pcr0: string;
  pcr1: string;
  pcr2: string;
}

/** One check, as stored. */
export interface EnclaveCheck {
  /** Unix seconds when our API asked. */
  checkedAt: number;
  evidence: Verdict<EvidenceStatus, EvidenceReason>;
  connection: Verdict<ConnectionStatus, ConnectionReason>;
  release: Verdict<ReleaseStatus, ReleaseReason>;
  /** Only from a verified document: an unverified one could say anything. */
  pcrs: EnclavePcrs | null;
  /** SHA-256 of the document's bytes as received; null when no document arrived. */
  documentSha256: string | null;
  /** SHA-256 of the TLS certificate we were served on the request that fetched it. */
  tlsCertSha256: string | null;
  /** The document's own signed timestamp, unix seconds; null unless verified. */
  documentTimestamp: number | null;
  /**
   * The source commit the endpoint's unsigned manifest names, 40 hex or null. "The endpoint says":
   * nothing signs it, so no verdict rests on it.
   */
  claimedCommit: string | null;
  /** Whether this check's raw document is still held: the newest returned, and each change. */
  documentAvailable: boolean;
}

/** What we observed of the measurement across our own verified checks. */
export interface EnclaveMeasurementHistory {
  /** The newest verified PCR0..2. */
  pcrs: EnclavePcrs;
  /** The first verified check of the current run of those values, unix seconds. */
  unchangedSince: number;
  /** How many times a verified check's PCR0..2 differed from the one before it. */
  changes: number;
  /** The first verified check we recorded, unix seconds: the window `changes` counts over. */
  recordingSince: number;
}

export type EnclaveReportState = "off" | "never-checked" | "checked";

export interface EnclaveAttestationReport {
  /** The hub's URL this deployment checks; null when it checks none. */
  endpoint: string | null;
  state: EnclaveReportState;
  intervalSeconds: number;
  staleAfterSeconds: number;
  latest: EnclaveCheck | null;
  /** The newest check whose evidence verified, unix seconds; null if none ever did. */
  lastVerifiedAt: number | null;
  measurement: EnclaveMeasurementHistory | null;
  /** Checks in the last 24 hours, and how many of them verified. */
  last24h: { checks: number; verified: number };
  /** Unix seconds when the API answered: the clock staleness is measured against. */
  asOf: number;
}

/**
 * The card's one-line summary. `enclave-verified` is deliberately not "verified": its release is not
 * checked. `code-matched` is all three verdicts at once: a real enclave, our connection reaching it,
 * and a measurement we rebuilt from source.
 */
export type AttestationHeadline =
  | "off"
  | "never-checked"
  | "stale"
  | "unreachable"
  | "failed"
  | "connection-mismatch"
  | "enclave-unbound"
  | "enclave-verified"
  | "code-matched";

export const ATTESTATION_HEADLINES: readonly AttestationHeadline[] = [
  "off",
  "never-checked",
  "stale",
  "unreachable",
  "failed",
  "connection-mismatch",
  "enclave-unbound",
  "enclave-verified",
  "code-matched",
];

/** Whether the latest check is too old to speak for the enclave now. */
export function isAttestationStale(report: EnclaveAttestationReport): boolean {
  return report.latest !== null && report.asOf - report.latest.checkedAt > report.staleAfterSeconds;
}

export function attestationHeadline(report: EnclaveAttestationReport): AttestationHeadline {
  if (report.state === "off") return "off";
  const latest = report.latest;
  if (latest === null) return "never-checked";
  if (isAttestationStale(report)) return "stale";
  if (latest.evidence.status === "unreachable") return "unreachable";
  if (latest.evidence.status === "failed") return "failed";
  if (latest.connection.status === "mismatch") return "connection-mismatch";
  // Verified evidence that names no certificate we could compare: an enclave exists, but our
  // connection is not shown to reach it.
  if (latest.connection.status === "not-checked") return "enclave-unbound";
  return reproducedRelease(latest.pcrs) ? "code-matched" : "enclave-verified";
}

const HEX = (len: number) => new RegExp(`^[0-9a-f]{${len}}$`);
const SHA256_HEX = HEX(64);
const PCR_HEX = HEX(96);
const COMMIT_HEX = HEX(40);

function isPcrs(v: unknown): boolean {
  if (typeof v !== "object" || v === null) return false;
  const p = v as Record<string, unknown>;
  return [p.pcr0, p.pcr1, p.pcr2].every(matches(PCR_HEX));
}

const isNullable = (v: unknown, ok: (x: unknown) => boolean) => v === null || ok(v);
const isInt = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v);
const matches = (re: RegExp) => (v: unknown) => typeof v === "string" && re.test(v);

function isVerdict(v: unknown, table: Readonly<Record<string, string>>): boolean {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.reason === "string" && table[r.reason] !== undefined && table[r.reason] === r.status
  );
}

export function isEnclaveCheck(value: unknown): value is EnclaveCheck {
  if (typeof value !== "object" || value === null) return false;
  const c = value as Record<string, unknown>;
  return (
    isInt(c.checkedAt) &&
    isVerdict(c.evidence, EVIDENCE_REASON_STATUS) &&
    isVerdict(c.connection, CONNECTION_REASON_STATUS) &&
    isVerdict(c.release, RELEASE_REASON_STATUS) &&
    isNullable(c.pcrs, isPcrs) &&
    isNullable(c.documentSha256, matches(SHA256_HEX)) &&
    isNullable(c.tlsCertSha256, matches(SHA256_HEX)) &&
    isNullable(c.documentTimestamp, isInt) &&
    isNullable(c.claimedCommit, matches(COMMIT_HEX)) &&
    typeof c.documentAvailable === "boolean" &&
    // A measurement stands only on verified evidence.
    (c.pcrs === null || (c.evidence as Verdict<string, string>).status === "verified")
  );
}

/** The adapter's version-skew tripwire for the private route. */
export function isEnclaveAttestationReport(value: unknown): value is EnclaveAttestationReport {
  if (typeof value !== "object" || value === null) return false;
  const r = value as Record<string, unknown>;
  const m = r.measurement as Record<string, unknown> | null | undefined;
  const day = r.last24h as Record<string, unknown> | undefined;
  return (
    isNullable(r.endpoint, (x) => typeof x === "string") &&
    isOneOf(["off", "never-checked", "checked"], r.state as string) &&
    isInt(r.intervalSeconds) &&
    isInt(r.staleAfterSeconds) &&
    isNullable(r.latest, isEnclaveCheck) &&
    isNullable(r.lastVerifiedAt, isInt) &&
    (m === null ||
      (typeof m === "object" &&
        m !== undefined &&
        isPcrs(m.pcrs) &&
        isInt(m.unchangedSince) &&
        isInt(m.changes) &&
        isInt(m.recordingSince))) &&
    typeof day === "object" &&
    day !== null &&
    isInt(day.checks) &&
    isInt(day.verified) &&
    isInt(r.asOf) &&
    // A checked report has a latest check; the other two have none.
    (r.state === "checked") === (r.latest !== null)
  );
}
