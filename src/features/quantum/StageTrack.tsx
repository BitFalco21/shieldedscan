import { QUANTUM_STAGES, type QuantumStage } from "@/domain";

export interface StageTrackProps {
  stage: QuantumStage;
}

/**
 * Five stages from research to mainnet, the current one lit. Stages before it are done; those
 * after it are not reached. Position, colour and the spoken label all say which is current.
 */
export function StageTrack({ stage }: StageTrackProps) {
  const at = QUANTUM_STAGES.indexOf(stage);
  return (
    <ol className="mt-3 grid grid-cols-5 gap-1" aria-label={`Stage: ${stage}`}>
      {QUANTUM_STAGES.map((name, i) => (
        <li
          key={name}
          aria-current={i === at ? "step" : undefined}
          className={`truncate border-t-[3px] pt-1.5 text-[9px] tracking-[0.06em] uppercase sm:text-[10px] sm:tracking-[0.12em] ${
            i < at
              ? "border-green-dim text-ink-dim"
              : i === at
                ? "border-green text-green"
                : "border-edge-faint text-ink-faint"
          }`}
        >
          {name}
        </li>
      ))}
    </ol>
  );
}
