import {
  AWS_NITRO_ROOT_SHA256,
  attestationHeadline,
  isAttestationStale,
  type EnclaveAttestationReport,
  type EnclaveCheck,
} from "@/domain";
import { CopyButton } from "@/components/CopyButton";
import { Panel } from "@/components/Panel";
import { formatCount, formatDateLong, shortHash, timeAgo } from "@/lib/format";
import { apiBaseUrl } from "@/lib/site";
import { AttestationRow } from "./AttestationRow";
import {
  CONNECTION_CAVEAT,
  CONNECTION_TEXT,
  EVIDENCE_TEXT,
  HEADLINE_TEXT,
  HEADLINE_TONE,
  RELEASE_TEXT,
  changeText,
  connectionBadge,
  evidenceBadge,
} from "./attestation-text";

export interface AttestationsPageProps {
  report: EnclaveAttestationReport;
}

/** Whole class strings: no verdict ever takes the accent colour. */
const HEADLINE_CLASS = {
  plain: "text-base text-ink-bright",
  warn: "text-base text-warn",
  quiet: "text-base text-ink-dim",
};

/** The newest raw document, served by the public API so a reader verifies exactly what we did. */
const DOCUMENT_URL = `${apiBaseUrl}/v1/network/attestations/document`;

/**
 * The attestations tab: one card for the zero-indexer hub, as this explorer's own checks found
 * it. Three verdicts, each with what it does not prove; the one measurement (PCR0) with the
 * changes we saw; and how to check the newest document without trusting us.
 */
export function AttestationsPage({ report }: AttestationsPageProps) {
  const headline = attestationHeadline(report);
  return (
    <Panel title="Zero-indexer hub">
      <p className={HEADLINE_CLASS[HEADLINE_TONE[headline]]} data-attestation-headline={headline}>
        {HEADLINE_TEXT[headline]}
      </p>
      {report.latest ? <Checked report={report} latest={report.latest} /> : null}
    </Panel>
  );
}

interface CheckedProps {
  report: EnclaveAttestationReport;
  latest: EnclaveCheck;
}

function Checked({ report, latest }: CheckedProps) {
  const stale = isAttestationStale(report);
  const m = report.measurement;
  return (
    <>
      <div className="mt-4">
        <AttestationRow
          label="Enclave evidence"
          badge={evidenceBadge(latest, stale)}
          text={EVIDENCE_TEXT[latest.evidence.reason]}
        />
        <AttestationRow
          label="Connection"
          badge={connectionBadge(latest, stale)}
          text={CONNECTION_TEXT[latest.connection.reason]}
          caveat={CONNECTION_CAVEAT}
        />
        <AttestationRow
          label="Code (release)"
          badge={{ label: "not checked", tone: "neutral" }}
          text={RELEASE_TEXT}
        />
      </div>

      {m ? (
        <div className="mt-2 border-t border-edge-faint pt-3">
          <div className="microlabel">Measurement · PCR0</div>
          <p className="mt-1.5 flex min-w-0 items-start gap-1 font-mono text-xs break-all text-ink-bright">
            <span className="min-w-0" data-pcr0>
              {m.pcr0}
            </span>
            <CopyButton value={m.pcr0} label="PCR0" />
          </p>
          <p className="mt-1 text-sm text-ink-dim">
            {changeText(
              m.changes,
              formatDateLong(m.unchangedSince),
              formatDateLong(m.recordingSince),
            )}
          </p>
          <p className="mt-1 text-xs text-ink-faint">
            The one measurement: PCR1 repeats it and PCR2 is shared by the platform.
          </p>
        </div>
      ) : null}

      <ul className="mt-4 grid gap-1.5 border-t border-edge-faint pt-3 text-sm text-ink-dim">
        <li>
          We last asked{" "}
          <span className="text-ink-bright">
            {report.endpoint === null ? "the hub" : new URL(report.endpoint).host}
          </span>{" "}
          {timeAgo(latest.checkedAt, report.asOf)}, and ask every {report.intervalSeconds / 60}{" "}
          minutes. {formatCount(report.last24h.verified)} of {formatCount(report.last24h.checks)}{" "}
          checks verified in the last 24 hours.
        </li>
        {latest.claimedCommit ? (
          <li>
            The endpoint says it runs commit{" "}
            <span className="font-mono text-ink-bright" title={latest.claimedCommit}>
              {latest.claimedCommit.slice(0, 7)}
            </span>
            . Nothing signs that claim.
          </li>
        ) : null}
        <li>Our own transaction lookups at the hub do not check this on each connection.</li>
        <li>
          Verify it yourself:{" "}
          {latest.documentAvailable ? (
            <a className="text-green hover:underline" href={DOCUMENT_URL}>
              download the newest document
            </a>
          ) : (
            "the newest document"
          )}{" "}
          with the nonce we sent, and check it against AWS&rsquo;s Nitro root (SHA-256{" "}
          <span className="font-mono">{shortHash(AWS_NITRO_ROOT_SHA256, 6)}</span>).
        </li>
      </ul>
    </>
  );
}
