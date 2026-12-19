import {
  postQuantumByteSharePct,
  postQuantumTxSharePct,
  spendSizeExtraBytes,
  spendSizeMultiple,
  type QuantumSpendCost,
} from "@/domain";
import { DataUnavailable } from "@/components/DataUnavailable";
import { Panel } from "@/components/Panel";
import { Unmeasured } from "@/components/Unmeasured";
import { formatBytes, formatCount, formatSharePct, formatZec } from "@/lib/format";
import { CostBars } from "./CostBars";
import { formatMultiple } from "./quantum-chain-format";

export interface SpendCostPanelProps {
  /** Null until the tracker's first pass, or when it could not be read. */
  cost: QuantumSpendCost | null;
}

const windowWords = (cost: QuantumSpendCost) =>
  cost.window === "since-nu8" ? "since NU8" : "over the last 30 days";

/** What a post-quantum spend costs against a legacy one, at the medians, with the samples. */
export function SpendCostPanel({ cost }: SpendCostPanelProps) {
  return (
    <Panel title="The cost of a quantum-safe spend" fill>
      {cost === null ? (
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
  const bytes = (b: number | null) => (b === null ? "no sample" : `${formatCount(b)} bytes`);
  const fee = (z: number | null) => (z === null ? "no sample" : formatZec(z));
  return (
    <>
      <p className="text-3xl leading-none font-light text-ink-bright">
        {multiple === null ? <Unmeasured /> : formatMultiple(multiple)}
      </p>
      {extra !== null && extra > 0 ? (
        <p className="mt-2 text-sm text-ink-dim">
          {`A post-quantum spend carries a hash-based signature: ${formatBytes(extra)} more.`}
        </p>
      ) : null}
      <div className="mt-4 space-y-4">
        <CostBars
          label="Size · median"
          rows={[
            {
              name: "Post-quantum",
              value: cost.postQuantum.medianBytes ?? 0,
              text: bytes(cost.postQuantum.medianBytes),
              emphasis: true,
            },
            {
              name: "Legacy",
              value: cost.legacy.medianBytes ?? 0,
              text: bytes(cost.legacy.medianBytes),
            },
          ]}
        />
        <CostBars
          label="Fee paid · median"
          rows={[
            {
              name: "Post-quantum",
              value: cost.postQuantum.medianFeeZat ?? 0,
              text: fee(cost.postQuantum.medianFeeZat),
              emphasis: true,
            },
            {
              name: "Legacy",
              value: cost.legacy.medianFeeZat ?? 0,
              text: fee(cost.legacy.medianFeeZat),
            },
          ]}
        />
      </div>
      <p className="mt-4 text-xs leading-relaxed text-ink-faint">
        {`1 input, 1–2 outputs, ${windowWords(cost)}: ${formatCount(cost.postQuantum.spends)} post-quantum and ${formatCount(cost.legacy.spends)} legacy spends.`}
        {txShare !== null && byteShare !== null
          ? ` Post-quantum transactions are ${formatSharePct(txShare)} of transactions and ${formatSharePct(byteShare)} of transaction bytes ${windowWords(cost)}.`
          : null}
      </p>
    </>
  );
}
