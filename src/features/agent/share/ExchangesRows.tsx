import {
  exchangeName,
  exchangeTotalLabel,
  exchangeUnseen,
  rankRows,
  type ExchangeTable,
} from "@/domain";
import { EcosystemLogo } from "@/components/EcosystemLogo";
import { ShareBar } from "@/components/ShareBar";
import { changeCell, zecCell } from "../table-view";
import { SheetTable } from "./SheetTable";

export interface ExchangesRowsProps {
  table: ExchangeTable;
}

const changeInk = (zat: number) =>
  zat === 0 ? "text-ink-dim" : zat < 0 ? "text-red" : "text-green";

/** Why a figure is missing: the exchange was not seen yet on that day, or it could not be read. */
const absent = (seen: string | null) => (
  <span className="text-[11px] text-ink-faint">
    {seen === null ? "unavailable" : `first seen ${seen}`}
  </span>
);

const change = (zat: number | null, seen: string | null) =>
  zat === null ? absent(seen) : <span className={changeInk(zat)}>{changeCell(zat)}</span>;

/** What each exchange's labelled addresses held, and how that changed. */
export function ExchangesRows({ table }: ExchangesRowsProps) {
  const { sort, order } = table.request;
  const rows = rankRows(table.rows, (r) => (sort === "held" ? r.heldZat : r.changeZat), order);
  const top = Math.max(...rows.map((r) => r.heldZat ?? 0), 1);
  return (
    <SheetTable
      template="grid-cols-[124px_minmax(0,1fr)_150px_150px]"
      columns={["Exchange", "", "Held, ZEC", "Change"]}
      rows={[
        ...rows.map((r) => {
          const unseen = exchangeUnseen(r, table.closing.day);
          return {
            key: r.id,
            cells: [
              <span key="name" className="flex items-center gap-2">
                <EcosystemLogo logo={r.id} />
                {exchangeName(r.id)}
              </span>,
              <ShareBar
                key="bar"
                pct={r.heldZat === null ? null : (100 * r.heldZat) / top}
                className="block h-[9px] w-full"
                fillClassName="text-green"
              />,
              r.heldZat === null ? absent(unseen.held) : zecCell(r.heldZat),
              change(r.changeZat, unseen.change),
            ],
          };
        }),
        ...(table.total === null
          ? []
          : [
              {
                key: "total",
                cells: [
                  exchangeTotalLabel(table),
                  "",
                  table.total.heldZat === null ? absent(null) : zecCell(table.total.heldZat),
                  change(table.total.changeZat, null),
                ],
              },
            ]),
      ]}
    />
  );
}
