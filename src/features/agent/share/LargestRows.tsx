import { utcDayFromSeconds, type LargestTable } from "@/domain";
import { formatCount, formatZecAmount, shortHash } from "@/lib/format";
import { SheetTable } from "./SheetTable";

export interface LargestRowsProps {
  table: LargestTable;
}

/** The largest transactions, amounts exact, without ranks: equal amounts would get different ones. */
export function LargestRows({ table }: LargestRowsProps) {
  return (
    <SheetTable
      template="grid-cols-[112px_minmax(0,1fr)_100px_88px]"
      columns={["Txid", "ZEC", "Day", "Block"]}
      rows={table.rows.map((r) => ({
        key: r.txid,
        cells: [
          shortHash(r.txid, 5),
          formatZecAmount(r.zat),
          <span key="day" className="text-ink-dim">
            {utcDayFromSeconds(r.timestamp)}
          </span>,
          <span key="block" className="text-ink-dim">
            {formatCount(r.height)}
          </span>,
        ],
      }))}
    />
  );
}
