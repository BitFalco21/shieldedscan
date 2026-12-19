import {
  keyOnChainShareFloorPct,
  keyStatusShown,
  type QuantumKeyShareDay,
  type QuantumKeyStatus,
} from "@/domain";
import { DataUnavailable } from "@/components/DataUnavailable";
import { Panel } from "@/components/Panel";
import { Unmeasured } from "@/components/Unmeasured";
import { formatCount, formatSharePct } from "@/lib/format";
import { coinTicker } from "@/lib/network";
import { KeyShareChart } from "./KeyShareChart";
import { KeySplitBar } from "./KeySplitBar";
import { KeySplitTable } from "./KeySplitTable";
import { readAt } from "./quantum-chain-format";
import { formatDayShort } from "./quantum-format";

export interface KeyOnChainPanelProps {
  /** Null until the first read is stored, or when the read failed. */
  status: QuantumKeyStatus | null;
  /** Null when the daily record could not be read. */
  history: readonly QuantumKeyShareDay[] | null;
  /** True when no split is stored yet, rather than its read having failed. */
  notYet?: boolean;
}

export const KEY_NOTE =
  "Counted by address, not by owner: one exchange holds many addresses. A key also reaches the chain the moment its owner spends, so “never spent” lasts only until then.";

/**
 * How much transparent ZEC sits at addresses whose public key is already on chain: the pool split
 * four ways at one block, adding up to it exactly, and the share each recorded day.
 */
export function KeyOnChainPanel({ status, history, notYet = false }: KeyOnChainPanelProps) {
  const first = history?.[0];
  return (
    <Panel
      className="mt-4"
      title="Public key on chain"
      action={
        status ? (
          <span className="text-right text-xs text-ink-faint">
            {readAt(status.height, status.timestamp)}
          </span>
        ) : undefined
      }
    >
      {status === null && notYet ? (
        <p className="text-sm text-ink-dim">Computed hourly; the first read is not stored yet.</p>
      ) : status === null ? (
        <DataUnavailable what="The split of the transparent pool" inset />
      ) : (
        <KeySplit status={status} />
      )}
      <div className="mt-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h3 className="microlabel text-ink-faint">
            Key on chain, share of transparent ZEC · daily
          </h3>
          {first ? (
            <span className="text-xs text-ink-faint">{`Recording from ${formatDayShort(Date.parse(`${first.day}T00:00:00Z`) / 1000)}`}</span>
          ) : null}
        </div>
        {history === null ? (
          <p className="mt-2 text-sm text-ink-dim">The daily record could not be read just now.</p>
        ) : history.length >= 2 ? (
          <div className="mt-2">
            <KeyShareChart days={history} />
          </div>
        ) : (
          <p className="mt-2 text-sm text-ink-dim">
            {first ? "The line starts with the second recorded day." : "Nothing recorded yet."}
          </p>
        )}
      </div>
    </Panel>
  );
}

function KeySplit({ status }: { status: QuantumKeyStatus }) {
  const shown = keyStatusShown(status);
  // Both rounded down: the sentence says "at least".
  const share = keyOnChainShareFloorPct(status);
  const atLeastZec = Math.floor(status.keyOnChain.zat / 1e8);
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className="text-4xl leading-none font-light text-ink-bright tabular-nums sm:text-5xl">
          {share === null ? <Unmeasured /> : formatSharePct(share, 1)}
        </span>
        <p className="max-w-xl text-sm leading-relaxed text-ink-dim">
          {`of transparent ZEC, at least ${formatCount(atLeastZec)} ${coinTicker}, sits at addresses whose public key is already on the Zcash chain.`}
        </p>
      </div>
      <div className="mt-4">
        <KeySplitBar parts={shown.parts} />
      </div>
      <div className="mt-3">
        <KeySplitTable parts={shown.parts} totalWholeZec={shown.totalWholeZec} />
      </div>
      <p className="mt-3 text-xs leading-relaxed text-ink-faint">{KEY_NOTE}</p>
    </>
  );
}
