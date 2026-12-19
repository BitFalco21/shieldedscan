import {
  postQuantumByteSharePct,
  postQuantumTxSharePct,
  spendSizeExtraBytes,
  spendSizeMultiple,
  type QuantumSpendCost,
  type QuantumSpendMedians,
} from "@/domain";
import { DataUnavailable } from "@/components/DataUnavailable";
import { Panel } from "@/components/Panel";
import { Unmeasured } from "@/components/Unmeasured";
import { formatBytes, formatCount, formatSharePct, formatZec } from "@/lib/format";
import { CostBars } from "./CostBars";
import { formatMultiple } from "./quantum-chain-format";
import { formatDayShort } from "./quantum-format";

export interface SpendCostPanelProps {
  /** Null until the tracker's first pass, or when it could not be read. */
  cost: QuantumSpendCost | null;
  /** True when no comparison is stored yet, rather than its read having failed. */
  notYet?: boolean;
}

/** "19 Dec 2026 17:10 UTC": when the stored comparison was computed, so a stale row shows its age. */
const computedAt = (t: number) => {
  const d = new Date(t * 1000);
  return `${formatDayShort(t)} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
};

const windowWords = (cost: QuantumSpendCost) =>
  cost.window === "since-nu8" ? "since NU8" : "over the last 30 days";

/** What a post-quantum spend costs against a legacy one, at the medians, with the samples. */
export function SpendCostPanel({ cost, notYet = false }: SpendCostPanelProps) {
  return (
    <Panel title="The cost of a post-quantum spend" fill>
      {cost === null && notYet ? (
        <p className="text-sm text-ink-dim">Computed hourly; the first read is not stored yet.</p>
      ) : cost === null ? (
        <DataUnavailable what="The spend comparison" inset />
      ) : (
        <SpendCost cost={cost} />
      )}
    </Panel>
  );
}

function SpendCost({ cost }: { cost: QuantumSpendCost }) {
  const multiple = spendSizeMultiple(cost);
  const extra = spendSizeExtraBytes(cost);
  const txShare = postQuantumTxSharePct(cost);
  const byteShare = postQuantumByteSharePct(cost);
  // With no spend of a kind there is no median to show; with spends whose fees are all unknown,
  // the fee is a figure we could not measure.
  const bytes = (m: QuantumSpendMedians) =>
    m.medianBytes === null ? "none" : `${formatCount(m.medianBytes)} bytes`;
  const fee = (m: QuantumSpendMedians) =>
    m.medianFeeZat !== null ? formatZec(m.medianFeeZat) : m.spends === 0 ? "none" : "fee unknown";
  const noPq = cost.postQuantum.spends === 0;
  return (
    <>
      {noPq ? (
        <p className="text-sm text-ink-dim">{`No post-quantum spend ${windowWords(cost)} yet.`}</p>
      ) : (
        <p className="text-3xl leading-none font-light text-ink-bright">
          {multiple === null ? <Unmeasured /> : formatMultiple(multiple)}
        </p>
      )}
      {multiple !== null && extra !== null && extra > 0 ? (
        <p className="mt-2 text-sm text-ink-dim">
          {`than a legacy spend, at the median: its hash-based signature adds ${formatBytes(extra)}.`}
        </p>
      ) : null}
      <div className="mt-4 space-y-4">
        <CostBars
          label="Size · median"
          rows={[
            {
              name: "Post-quantum",
              value: cost.postQuantum.medianBytes ?? 0,
              text: bytes(cost.postQuantum),
              emphasis: true,
            },
            {
              name: "Legacy",
              value: cost.legacy.medianBytes ?? 0,
              text: bytes(cost.legacy),
            },
          ]}
        />
        <CostBars
          label="Fee paid · median"
          rows={[
            {
              name: "Post-quantum",
              value: cost.postQuantum.medianFeeZat ?? 0,
              text: fee(cost.postQuantum),
              emphasis: true,
            },
            {
              name: "Legacy",
              value: cost.legacy.medianFeeZat ?? 0,
              text: fee(cost.legacy),
            },
          ]}
        />
      </div>
      <p className="mt-4 text-xs leading-relaxed text-ink-faint">
        {`Blocks ${formatCount(cost.fromHeight)}–${formatCount(cost.toHeight)}, computed ${computedAt(cost.computedAt)}. `}
        {`1 input, 1–2 outputs, ${windowWords(cost)}: ${formatCount(cost.postQuantum.spends)} post-quantum and ${formatCount(cost.legacy.spends)} legacy spends.`}
        {txShare !== null && byteShare !== null
          ? ` Post-quantum transactions are ${formatSharePct(txShare)} of transactions and ${formatSharePct(byteShare)} of transaction bytes ${windowWords(cost)}.`
          : null}
      </p>
    </>
  );
}
