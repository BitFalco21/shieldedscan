import type { EnclaveMeasurementHistory } from "@/domain";
import { CopyButton } from "@/components/CopyButton";
import { formatDateLong } from "@/lib/format";
import { changeText } from "./attestation-text";

export interface AttestationMeasurementProps {
  measurement: EnclaveMeasurementHistory;
}

/**
 * The newest verified PCR0..2 and how often we saw them change. PCR1 is folded into PCR0 only
 * where this document shows them equal, so the card never claims one measurement it did not see.
 */
export function AttestationMeasurement({ measurement: m }: AttestationMeasurementProps) {
  const { pcr0, pcr1, pcr2 } = m.pcrs;
  const same = pcr1 === pcr0;
  return (
    <div className="mt-2 border-t border-edge-faint pt-3">
      <Register name={same ? "PCR0 = PCR1" : "PCR0"} value={pcr0} lead />
      {same ? null : <Register name="PCR1" value={pcr1} />}
      <Register name="PCR2" value={pcr2} />
      <p className="mt-2 text-sm text-ink-dim">
        {changeText(m.changes, formatDateLong(m.unchangedSince), formatDateLong(m.recordingSince))}
      </p>
    </div>
  );
}

function Register({ name, value, lead = false }: { name: string; value: string; lead?: boolean }) {
  return (
    <div className={lead ? "" : "mt-2"}>
      <div className="microlabel">Measurement · {name}</div>
      <p
        className={
          lead
            ? "mt-1 flex min-w-0 items-start gap-1 font-mono text-xs break-all text-ink-bright"
            : "mt-1 flex min-w-0 items-start gap-1 font-mono text-xs break-all text-ink-dim"
        }
      >
        <span className="min-w-0" data-pcr={name}>
          {value}
        </span>
        <CopyButton value={value} label={name} />
      </p>
    </div>
  );
}
