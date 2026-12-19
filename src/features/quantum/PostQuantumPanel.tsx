import { daysSinceNu8, type QuantumPostQuantum } from "@/domain";
import { DataUnavailable } from "@/components/DataUnavailable";
import { Panel } from "@/components/Panel";
import { formatCount } from "@/lib/format";
import { PostQuantumChart } from "./PostQuantumChart";
import { formatZec2, readAt } from "./quantum-chain-format";

export interface PostQuantumPanelProps {
  /** Null when the index could not be read. */
  pq: QuantumPostQuantum | null;
}

/** A fact beside the balance: plain text in a hairline box, readable at a phone's size. */
const CHIP = "rounded border border-edge-faint px-2 py-0.5 text-xs text-ink-dim tabular-nums";

/** ZEC moved into post-quantum (Bonsai) coins since NU8, at the index's tip, and its path. */
export function PostQuantumPanel({ pq }: PostQuantumPanelProps) {
  return (
    <Panel
      title="Post-quantum coins since NU8"
      action={
        pq ? (
          <span className="text-right text-xs text-ink-faint">
            {readAt(pq.height, pq.timestamp)}
          </span>
        ) : undefined
      }
      fill
    >
      {pq === null ? (
        <DataUnavailable what="The post-quantum coins" inset />
      ) : (
        <>
          <p className="text-3xl leading-none font-light text-ink-bright tabular-nums">
            {formatZec2(pq.balanceZat)}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <span className={CHIP}>{`${formatCount(pq.fundedAddresses)} addresses`}</span>
            <span className={CHIP}>{`${formatCount(pq.spends)} spends`}</span>
            <span className={CHIP}>
              {`day ${formatCount(daysSinceNu8(pq.nu8Timestamp, pq.timestamp))} · NU8 at block\u00a0${formatCount(pq.nu8Height)}`}
            </span>
          </div>
          {pq.points.length >= 2 ? (
            <div className="mt-4">
              <PostQuantumChart points={pq.points} grain={pq.grain} until={pq.timestamp} />
            </div>
          ) : null}
        </>
      )}
    </Panel>
  );
}
