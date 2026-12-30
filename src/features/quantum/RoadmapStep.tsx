import { quantumStepAt, type QuantumStatus, type QuantumStep } from "@/domain";
import { Badge, type BadgeTone } from "@/components/Badge";
import { StageTrack } from "./StageTrack";
import { formatDayShort } from "./quantum-format";

export interface RoadmapStepProps {
  step: QuantumStep;
  /** The mainnet tip the page read, so a scheduled step shows live once the chain reaches it. */
  height: number | null;
}

/**
 * Live is the accent; scheduled is the dim accent, set but not yet reached; a proposal is the
 * warning role, since it is not scheduled; research is neutral.
 */
const TONE: Record<QuantumStatus, BadgeTone> = {
  live: "accent",
  scheduled: "dim",
  proposed: "warn",
  research: "outline",
};

/** One step of the plan: what it is, the stage it has reached, and what it does and does not cover. */
export function RoadmapStep({ step, height }: RoadmapStepProps) {
  const { status, stage } = quantumStepAt(step, height);
  const checked = formatDayShort(Date.parse(`${step.verifiedOn}T00:00:00Z`) / 1000);
  return (
    <li
      id={step.id}
      className="hairline-b grid scroll-mt-20 gap-6 py-5 last:border-0 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]"
      data-step={step.id}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Badge tone={TONE[status]}>{status}</Badge>
          <h3 className="text-[15px] text-ink-bright">{step.title}</h3>
        </div>
        <p className="mt-2.5 text-sm leading-relaxed text-ink-dim">{step.what}</p>
        {step.caveat === undefined ? null : (
          <p className="mt-2 text-xs leading-relaxed text-ink-faint">{step.caveat}</p>
        )}
        <StageTrack stage={stage} />
      </div>
      <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 gap-y-1.5 text-xs">
        <dt className="text-ink-faint">covers</dt>
        <dd className="text-ink">{step.covers}</dd>
        <dt className="text-ink-faint">not</dt>
        <dd className="text-ink-dim">{step.not}</dd>
        <dt className="text-ink-faint">when</dt>
        <dd className="text-ink">{step.when}</dd>
        <dt className="text-ink-faint">who</dt>
        <dd className="text-ink">{step.who}</dd>
        <dt className="text-ink-faint">source</dt>
        <dd className="flex flex-col gap-0.5">
          {step.sources.map((source) => (
            <a
              key={source.href}
              href={source.href}
              rel="noreferrer"
              target="_blank"
              className="break-words text-green hover:underline"
            >
              <span>{source.label}</span> <span aria-hidden>↗</span>
              <span className="sr-only"> (opens a new tab)</span>
            </a>
          ))}
        </dd>
        <dt className="text-ink-faint">checked</dt>
        <dd className="text-ink-dim">
          <time dateTime={step.verifiedOn}>{checked}</time>
        </dd>
      </dl>
    </li>
  );
}
