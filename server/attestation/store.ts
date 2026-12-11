import type { Pool } from "pg";
import {
  ATTESTATION_INTERVAL_SECONDS,
  ATTESTATION_STALE_AFTER_SECONDS,
  CONNECTION_REASON_STATUS,
  EVIDENCE_REASON_STATUS,
  RELEASE_REASON_STATUS,
  type ConnectionReason,
  type EnclaveAttestationReport,
  type EnclaveCheck,
  type EnclavePcrs,
  type EvidenceReason,
  type ReleaseReason,
  connectionVerdict,
  evidenceVerdict,
} from "@/domain";

/**
 * Every attestation check, one row each, in `enclave_attestation_check` (`schema.sql`). A failure
 * is stored like a success: an enclave that stopped answering must read as such, never as a gap.
 *
 * The raw document is kept only for the newest check that returned one and for each check whose
 * PCR0..2 differ from the verified one before it: enough to re-verify what we said now and at every
 * change, without keeping ~1 MB a day of identical documents.
 */

export interface CheckRecord {
  endpoint: string;
  checkedAt: number;
  evidence: EvidenceReason;
  connection: ConnectionReason;
  release: ReleaseReason;
  pcrs: EnclavePcrs | null;
  documentSha256: string | null;
  tlsCertSha256: string | null;
  documentTimestamp: number | null;
  claimedCommit: string | null;
  /** The nonce we sent, base64: stored with the document so a reader can re-verify it. */
  nonce: string;
  document: Uint8Array | null;
}

/** The newest stored document, as a file a reader can verify for themselves. */
export interface StoredDocument {
  checkedAt: number;
  /** What our check found for this document: a failed one is kept so it can be examined. */
  evidence: EvidenceReason;
  /** Whether it came from the newest check, or from an older one kept at a change. */
  newest: boolean;
  nonce: string;
  tlsCertSha256: string | null;
  document: Buffer;
}

export interface AttestationStore {
  record(check: CheckRecord): Promise<void>;
  report(endpoint: string | null, nowSeconds: number): Promise<EnclaveAttestationReport>;
  latestDocument(endpoint: string): Promise<StoredDocument | null>;
}

interface CheckRow {
  checked_at: string;
  evidence_reason: string;
  connection_reason: string;
  release_reason: string;
  pcr0: string | null;
  pcr1: string | null;
  pcr2: string | null;
  document_sha256: string | null;
  tls_cert_sha256: string | null;
  document_timestamp: string | null;
  claimed_commit: string | null;
  has_document: boolean;
}

/** A stored reason outside today's vocabulary is a schema drift, and loud. */
function known<T extends string>(table: Readonly<Record<string, string>>, value: string): T {
  if (table[value] === undefined) throw new Error(`unknown attestation reason ${value}`);
  return value as T;
}

/** The three registers, or null: the schema stores all three or none. */
function pcrsOf(row: { pcr0: string | null; pcr1: string | null; pcr2: string | null }) {
  return row.pcr0 !== null && row.pcr1 !== null && row.pcr2 !== null
    ? { pcr0: row.pcr0, pcr1: row.pcr1, pcr2: row.pcr2 }
    : null;
}

/** One comparable value for a change in any of PCR0..2. */
const MEASUREMENT_SQL = "pcr0 || ':' || pcr1 || ':' || pcr2";

function toCheck(row: CheckRow): EnclaveCheck {
  return {
    checkedAt: Number(row.checked_at),
    evidence: evidenceVerdict(known<EvidenceReason>(EVIDENCE_REASON_STATUS, row.evidence_reason)),
    connection: connectionVerdict(
      known<ConnectionReason>(CONNECTION_REASON_STATUS, row.connection_reason),
    ),
    release: {
      status: "not-checked",
      reason: known<ReleaseReason>(RELEASE_REASON_STATUS, row.release_reason),
    },
    pcrs: pcrsOf(row),
    documentSha256: row.document_sha256,
    tlsCertSha256: row.tls_cert_sha256,
    documentTimestamp: row.document_timestamp === null ? null : Number(row.document_timestamp),
    claimedCommit: row.claimed_commit,
    documentAvailable: row.has_document,
  };
}

export class PostgresAttestationStore implements AttestationStore {
  constructor(private readonly pool: Pool) {}

  async record(c: CheckRecord): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const prev = await client.query<{ pcr0: string; pcr1: string; pcr2: string }>(
        `SELECT pcr0, pcr1, pcr2 FROM enclave_attestation_check
          WHERE endpoint = $1 AND evidence_status = 'verified'
          ORDER BY checked_at DESC, id DESC LIMIT 1`,
        [c.endpoint],
      );
      const before = prev.rows[0];
      const changed =
        c.pcrs !== null &&
        (before === undefined ||
          before.pcr0 !== c.pcrs.pcr0 ||
          before.pcr1 !== c.pcrs.pcr1 ||
          before.pcr2 !== c.pcrs.pcr2);
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO enclave_attestation_check
           (endpoint, checked_at, evidence_status, evidence_reason, connection_status,
            connection_reason, release_status, release_reason, pcr0, pcr1, pcr2, document_sha256,
            tls_cert_sha256, document_timestamp, claimed_commit, nonce, document, keep_document)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
         RETURNING id`,
        [
          c.endpoint,
          c.checkedAt,
          EVIDENCE_REASON_STATUS[c.evidence],
          c.evidence,
          CONNECTION_REASON_STATUS[c.connection],
          c.connection,
          RELEASE_REASON_STATUS[c.release],
          c.release,
          c.pcrs?.pcr0 ?? null,
          c.pcrs?.pcr1 ?? null,
          c.pcrs?.pcr2 ?? null,
          c.documentSha256,
          c.tlsCertSha256,
          c.documentTimestamp,
          c.claimedCommit,
          c.nonce,
          c.document === null ? null : Buffer.from(c.document),
          changed,
        ],
      );
      // A check that got no document leaves the newest one in place, so a document stays to download.
      if (c.document !== null) {
        await client.query(
          `UPDATE enclave_attestation_check SET document = NULL
          WHERE endpoint = $1 AND id <> $2 AND NOT keep_document AND document IS NOT NULL`,
          [c.endpoint, inserted.rows[0]!.id],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async report(endpoint: string | null, nowSeconds: number): Promise<EnclaveAttestationReport> {
    const base = {
      endpoint,
      intervalSeconds: ATTESTATION_INTERVAL_SECONDS,
      staleAfterSeconds: ATTESTATION_STALE_AFTER_SECONDS,
      asOf: nowSeconds,
    };
    if (endpoint === null) {
      return {
        ...base,
        state: "off",
        latest: null,
        lastVerifiedAt: null,
        measurement: null,
        last24h: { checks: 0, verified: 0 },
      };
    }
    const [latest, history, day] = await Promise.all([
      this.pool.query<CheckRow>(
        `SELECT checked_at, evidence_reason, connection_reason, release_reason, pcr0, pcr1, pcr2,
                document_sha256, tls_cert_sha256, document_timestamp, claimed_commit,
                document IS NOT NULL AS has_document
           FROM enclave_attestation_check WHERE endpoint = $1
          ORDER BY checked_at DESC, id DESC LIMIT 1`,
        [endpoint],
      ),
      // The measurement's runs over our own verified checks: a change is PCR0..2 differing from the
      // verified check before it, and the current run starts at the newest change.
      this.pool.query<{
        pcr0: string | null;
        pcr1: string | null;
        pcr2: string | null;
        last_verified: string | null;
        changes: string;
        recording_since: string | null;
        run_start: string | null;
      }>(
        `WITH v AS (
           SELECT id, checked_at, pcr0, pcr1, pcr2, ${MEASUREMENT_SQL} AS m,
                  lag(${MEASUREMENT_SQL}) OVER (ORDER BY checked_at, id) AS prev
             FROM enclave_attestation_check
            WHERE endpoint = $1 AND evidence_status = 'verified'
         ),
         newest AS (SELECT pcr0, pcr1, pcr2 FROM v ORDER BY checked_at DESC, id DESC LIMIT 1)
         SELECT (SELECT pcr0 FROM newest) AS pcr0,
                (SELECT pcr1 FROM newest) AS pcr1,
                (SELECT pcr2 FROM newest) AS pcr2,
                max(checked_at) AS last_verified,
                count(*) FILTER (WHERE prev IS NOT NULL AND prev <> m) AS changes,
                min(checked_at) AS recording_since,
                max(checked_at) FILTER (WHERE prev IS NULL OR prev <> m) AS run_start
           FROM v`,
        [endpoint],
      ),
      this.pool.query<{ checks: string; verified: string }>(
        `SELECT count(*) AS checks, count(*) FILTER (WHERE evidence_status = 'verified') AS verified
           FROM enclave_attestation_check WHERE endpoint = $1 AND checked_at > $2`,
        [endpoint, nowSeconds - 86_400],
      ),
    ]);
    const h = history.rows[0];
    const row = latest.rows[0];
    const pcrs = h ? pcrsOf(h) : null;
    return {
      ...base,
      state: row === undefined ? "never-checked" : "checked",
      latest: row === undefined ? null : toCheck(row),
      lastVerifiedAt: h?.last_verified == null ? null : Number(h.last_verified),
      measurement:
        h && pcrs && h.run_start !== null && h.recording_since !== null
          ? {
              pcrs,
              unchangedSince: Number(h.run_start),
              changes: Number(h.changes),
              recordingSince: Number(h.recording_since),
            }
          : null,
      last24h: {
        checks: Number(day.rows[0]?.checks ?? 0),
        verified: Number(day.rows[0]?.verified ?? 0),
      },
    };
  }

  async latestDocument(endpoint: string): Promise<StoredDocument | null> {
    const { rows } = await this.pool.query<{
      checked_at: string;
      evidence_reason: string;
      nonce: string;
      tls_cert_sha256: string | null;
      document: Buffer;
      newest: boolean;
    }>(
      `SELECT checked_at, evidence_reason, nonce, tls_cert_sha256, document,
              id = (SELECT id FROM enclave_attestation_check WHERE endpoint = $1
                     ORDER BY checked_at DESC, id DESC LIMIT 1) AS newest
         FROM enclave_attestation_check
        WHERE endpoint = $1 AND document IS NOT NULL
        ORDER BY checked_at DESC, id DESC LIMIT 1`,
      [endpoint],
    );
    const r = rows[0];
    return r
      ? {
          checkedAt: Number(r.checked_at),
          evidence: known<EvidenceReason>(EVIDENCE_REASON_STATUS, r.evidence_reason),
          newest: r.newest,
          nonce: r.nonce,
          tlsCertSha256: r.tls_cert_sha256,
          document: r.document,
        }
      : null;
  }
}
