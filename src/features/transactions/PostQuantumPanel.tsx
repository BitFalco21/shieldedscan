import type { PqDirection, Transaction } from "@/domain";
import { pqDirection, pqSideTotals } from "@/domain";
import { InfoTip } from "@/components/InfoTip";
import { Panel } from "@/components/Panel";
import { Unmeasured } from "@/components/Unmeasured";
import { formatBytes, formatSharePct, formatZec } from "@/lib/format";
import { PqSpendRow } from "./PqSpendRow";

export interface PostQuantumPanelProps {
  tx: Transaction;
}

const HINT =
  "Post-quantum coins (ZIP 273, NU8) can only be spent with Bonsai signatures, which are large. A spend reveals the keys that had to sign.";

/** One sentence: how much moved, and which way relative to post-quantum coins. */
function directionSentence(direction: PqDirection, inZat: number, outZat: number): string {
  switch (direction) {
    case "into":
      return `${formatZec(outZat)} goes into post-quantum coins.`;
    case "out":
      return `${formatZec(inZat)} comes out of post-quantum coins.`;
    case "within":
      return `${formatZec(inZat)} spent from post-quantum coins, ${formatZec(outZat)} paid into post-quantum coins.`;
    case "mined":
      return `${formatZec(outZat)} of the block reward is paid into post-quantum coins.`;
  }
}

/**
 * What a transaction does with post-quantum coins: which way value moves and, for each coin it
 * spends, who had to sign and who did. Renders nothing for a transaction touching none.
 */
export function PostQuantumPanel({ tx }: PostQuantumPanelProps) {
  const direction = pqDirection(tx);
  if (direction === null) return null;
  const { inZat, outZat } = pqSideTotals(tx);
  const spends = tx.pqSpends;
  const scriptBytes = (spends ?? []).reduce((total, s) => total + s.scriptBytes, 0);
  return (
    <Panel
      title="POST-QUANTUM"
      className="mt-3"
      hint={<InfoTip text={HINT} label="post-quantum coins" />}
    >
      <p className="text-sm text-ink">{directionSentence(direction, inZat, outZat)}</p>
      {spends === null ? (
        <p className="mt-3 text-xs text-ink-dim">
          Spend details <Unmeasured /> right now.
        </p>
      ) : spends !== undefined && spends.length > 0 ? (
        <>
          <ul className="mt-3 space-y-3">
            {spends.map((spend) => (
              <PqSpendRow
                key={spend.inputIndex}
                spend={spend}
                address={tx.transparentInputs[spend.inputIndex]?.address ?? ""}
                confirmed={tx.blockHeight !== null}
              />
            ))}
          </ul>
          {tx.sizeBytes > 0 ? (
            <p className="mt-3 text-xs text-ink-dim">
              Spend data: <span className="tabular-nums">{formatBytes(scriptBytes)}</span> of this
              transaction&apos;s <span className="tabular-nums">{formatBytes(tx.sizeBytes)}</span>{" "}
              <span className="tabular-nums">
                ({formatSharePct((scriptBytes / tx.sizeBytes) * 100, 0)})
              </span>
              .
            </p>
          ) : null}
        </>
      ) : null}
    </Panel>
  );
}
