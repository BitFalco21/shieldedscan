import {
  IRONWOOD_ACTIVATION,
  QUANTUM_EXPOSURES,
  QUANTUM_ROADMAP,
  type IronwoodSharePoint,
  type QuantumChainAnalytics,
  type QuantumChainPart,
  type QuantumSupply,
} from "@/domain";
import { DataUnavailable } from "@/components/DataUnavailable";
import { PageHeader } from "@/components/PageHeader";
import { Panel } from "@/components/Panel";
import { formatCount } from "@/lib/format";
import { IronwoodShareChart } from "./IronwoodShareChart";
import { KeyOnChainPanel } from "./KeyOnChainPanel";
import { PostQuantumPanel } from "./PostQuantumPanel";
import { SpendCostPanel } from "./SpendCostPanel";
import { QuantumHero } from "./QuantumHero";
import { QuantumStats } from "./QuantumStats";
import { RoadmapStep } from "./RoadmapStep";
import { SHARE_TITLE, formatDayShort } from "./quantum-format";

export interface QuantumPageProps {
  /** Null when the supply read failed: the figures say so, the plan and the exposures still render. */
  supply: QuantumSupply | null;
  /** Null when the daily closes could not be read. */
  shareSeries: IronwoodSharePoint[] | null;
  /** The chain sections (key split, post-quantum coins, spend cost); null when the read failed. */
  chain: QuantumChainAnalytics | null;
}

/** "daily closes since NU6.3 (28 Jul 2026)": the chart's start, from the activation constant. */
const SINCE_NU63 = `daily closes since NU6.3 (${formatDayShort(
  Date.parse(`${IRONWOOD_ACTIVATION.day}T00:00:00Z`) / 1000,
)})`;

export const QUANTUM_LEDE =
  "Zcash is not yet quantum-secure. What is already on chain, what moved to post-quantum coins and what that costs, and the main planned steps, each with its source.";

/**
 * `/quantum` — what is built for a quantum future, what is still exposed, and the main planned steps.
 *
 * The live figures come from one supply read and print the block it was taken at; the chart is
 * daily closes. The plan and the exposures are committed text from `domain/quantum-roadmap.ts`,
 * the same constant Zeno answers from, each step with its sources and the day they were read.
 */
export function QuantumPage({ supply, shareSeries, chain }: QuantumPageProps) {
  // A part that is null without having failed is one the tracker has not stored yet.
  const notYet = (part: QuantumChainPart) =>
    chain !== null && chain[part] === null && !(chain.failed ?? []).includes(part);
  return (
    <>
      <PageHeader
        eyebrow="ANALYTICS · QUANTUM"
        title="Quantum readiness"
        lede={QUANTUM_LEDE}
        meta={
          supply ? <span>{`Pool balances at block ${formatCount(supply.height)}`}</span> : undefined
        }
      />

      <QuantumHero supply={supply} />

      <KeyOnChainPanel
        status={chain?.keyStatus ?? null}
        history={chain === null ? null : chain.keyShareHistory}
        notYet={notYet("keyStatus")}
      />
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <PostQuantumPanel pq={chain?.postQuantum ?? null} />
        <SpendCostPanel cost={chain?.spendCost ?? null} notYet={notYet("spendCost")} />
      </div>

      <QuantumStats supply={supply} />

      <Panel
        className="mt-4"
        title={SHARE_TITLE}
        action={<span className="text-right text-xs text-ink-faint">{SINCE_NU63}</span>}
      >
        {shareSeries === null ? (
          <DataUnavailable what="The daily pool balances" inset />
        ) : shareSeries.length < 2 ? (
          <p className="text-sm text-ink-dim">Not enough daily closes since NU6.3 to draw yet.</p>
        ) : (
          <>
            <IronwoodShareChart points={shareSeries} />
            <p className="mt-2 text-xs text-ink-faint">
              Ironwood ÷ (Ironwood + Orchard + Sapling) at each day&apos;s last block. Today is left
              out until it closes.
            </p>
          </>
        )}
      </Panel>

      <Panel
        className="mt-4"
        title="The plan, step by step"
        action={
          <span className="text-right text-xs text-ink-faint">
            only live and scheduled rows have a set mainnet height
          </span>
        }
      >
        <ol className="-my-5">
          {QUANTUM_ROADMAP.map((step) => (
            <RoadmapStep key={step.id} step={step} height={supply?.height ?? null} />
          ))}
        </ol>
      </Panel>

      <Panel className="mt-4 mb-10" title="Not protected yet">
        <div className="grid gap-5 md:grid-cols-2">
          {QUANTUM_EXPOSURES.map((e) => (
            <div key={e.id}>
              <h3 className="text-sm text-ink-bright">{e.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-dim">{e.text}</p>
            </div>
          ))}
        </div>
      </Panel>
    </>
  );
}
