import type { QuantumKeyPartShown } from "@/domain";
import { formatCount } from "@/lib/format";
import { KeySwatch } from "./KeySwatch";
import { KEY_PART_LABEL, formatHundredths } from "./quantum-chain-format";

export interface KeySplitTableProps {
  parts: readonly QuantumKeyPartShown[];
  totalWholeZec: number;
}

/**
 * Two columns on a phone (the label takes its own line above them), four from `sm`. The address
 * count is hidden on a phone: the ZEC and the share are what a reader compares.
 */
const ROW =
  "grid grid-cols-2 gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[minmax(0,1fr)_7.5rem_9rem_6.5rem] sm:items-baseline";
const NUM = "text-right tabular-nums";

export function KeySplitTable({ parts, totalWholeZec }: KeySplitTableProps) {
  return (
    <div role="table" aria-label="The transparent pool by whether its public key is on chain">
      <div role="row" className={`${ROW} hairline-b microlabel whitespace-nowrap text-ink-faint`}>
        {/* Read by a screen reader at every width, so each row's first cell keeps its header. */}
        <span role="columnheader" className="sr-only sm:not-sr-only">
          Status
        </span>
        <span role="columnheader" className={NUM}>
          ZEC
        </span>
        <span role="columnheader" className={NUM}>
          Of transparent
        </span>
        <span role="columnheader" className={`${NUM} hidden sm:block`}>
          Addresses
        </span>
      </div>
      {parts.map((p) => (
        <div key={p.id} role="row" className={`${ROW} hairline-b text-sm`}>
          <span
            role="rowheader"
            className="col-span-2 flex items-center gap-2.5 text-ink sm:col-span-1"
          >
            <KeySwatch id={p.id} />
            {KEY_PART_LABEL[p.id]}
          </span>
          <span role="cell" className={`${NUM} text-ink-bright`}>
            {formatCount(p.wholeZec)}
          </span>
          <span role="cell" className={`${NUM} text-ink-dim`}>
            {formatHundredths(p.hundredths, p.zat)}
          </span>
          <span role="cell" className={`${NUM} hidden text-ink-dim sm:block`}>
            {p.addresses === null ? "—" : formatCount(p.addresses)}
          </span>
        </div>
      ))}
      <div role="row" className={`${ROW} text-sm`}>
        <span role="rowheader" className="col-span-2 text-ink-dim sm:col-span-1">
          Total, equal to the transparent pool
        </span>
        <span role="cell" className={`${NUM} text-ink-bright`}>
          {formatCount(totalWholeZec)}
        </span>
        <span role="cell" className={`${NUM} text-ink-dim`}>
          100%
        </span>
        <span role="cell" className="hidden sm:block" />
      </div>
    </div>
  );
}
