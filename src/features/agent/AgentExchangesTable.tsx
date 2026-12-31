"use client";

import { useState } from "react";
import {
  exchangeName,
  exchangeTotalLabel,
  exchangeUnseen,
  rankRows,
  tableTitle,
  type ExchangeSort,
  type ExchangeTable,
} from "@/domain";
import { DataTable } from "@/components/DataTable";
import { EcosystemLogo } from "@/components/EcosystemLogo";
import Link from "@/components/Link";
import { ShareBar } from "@/components/ShareBar";
import { Unmeasured } from "@/components/Unmeasured";
import { formatCount, formatSharePct } from "@/lib/format";
import { SortHead } from "./SortHead";
import { changeCell, sortedAs, WIDE, zecCell, type TableSort } from "./table-view";

export interface AgentExchangesTableProps {
  table: ExchangeTable;
}

const changeInk = (zat: number) =>
  zat === 0 ? "text-ink-dim" : zat < 0 ? "text-red" : "text-green";

/** A missing figure: the day the exchange was first seen when that is why, else unavailable. */
function Absent({ seen }: { seen: string | null }) {
  if (seen === null) return <Unmeasured />;
  return (
    <span className="text-xs text-ink-faint">
      first seen <span className="whitespace-nowrap">{seen}</span>
    </span>
  );
}

/** What each exchange's labelled addresses held at the close, and how that changed. */
export function AgentExchangesTable({ table }: AgentExchangesTableProps) {
  const [sort, setSort] = useState<TableSort<ExchangeSort>>({
    by: table.request.sort,
    order: table.request.order,
  });
  const rows = rankRows(
    table.rows,
    (r) => (sort.by === "held" ? r.heldZat : r.changeZat),
    sort.order,
  );
  const { total } = table;
  // A share needs the whole it is a share of.
  const whole = total?.heldZat ?? null;
  // Beside a sum, the addresses that sum counts.
  const totalAddresses = table.rows.reduce(
    (sum, r) => sum + (whole !== null && r.heldZat === null ? 0 : r.addresses),
    0,
  );
  return (
    <DataTable
      caption={tableTitle(table)}
      density="compact"
      columns={[
        { label: "EXCHANGE" },
        {
          label: <SortHead by="held" label="HELD, ZEC" sort={sort} onSort={setSort} />,
          name: "Held, ZEC",
          align: "right",
          sorted: sortedAs(sort, "held"),
        },
        ...(whole === null
          ? []
          : [
              {
                label: "SHARE",
                align: "right" as const,
                className: WIDE,
                name: "Share of the total",
              },
            ]),
        {
          label: <SortHead by="change" label="CHANGE" sort={sort} onSort={setSort} />,
          name: `Change in ZEC since the close of ${table.changeFrom.day}`,
          align: "right",
          sorted: sortedAs(sort, "change"),
        },
        { label: "ADDR", align: "right", className: WIDE, name: "Labelled addresses" },
      ]}
    >
      {rows.map((r) => {
        const unseen = exchangeUnseen(r, table.closing.day);
        return (
          <tr key={r.id} className="hairline-b last:border-0">
            <td>
              <Link
                href={`/exchanges?exchange=${r.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex w-fit items-center gap-2 font-bold whitespace-nowrap text-ink-bright hover:text-green"
              >
                <EcosystemLogo logo={r.id} />
                {exchangeName(r.id)}
              </Link>
            </td>
            <td className="text-right text-ink-bright tabular-nums">
              {r.heldZat === null ? <Absent seen={unseen.held} /> : zecCell(r.heldZat)}
            </td>
            {whole !== null && (
              <td className={`${WIDE} text-ink-dim tabular-nums`}>
                {r.heldZat !== null && whole > 0 && (
                  <span className="flex items-center justify-end gap-3">
                    <ShareBar
                      pct={(100 * r.heldZat) / whole}
                      className="h-1.5 w-24"
                      fillClassName="text-green-dim"
                    />
                    <span className="w-12 text-right">
                      {formatSharePct((100 * r.heldZat) / whole)}
                    </span>
                  </span>
                )}
              </td>
            )}
            <td
              className={[
                "text-right tabular-nums",
                r.changeZat === null ? "" : changeInk(r.changeZat),
              ].join(" ")}
            >
              {r.changeZat === null ? <Absent seen={unseen.change} /> : changeCell(r.changeZat)}
            </td>
            <td className={`${WIDE} text-right text-ink-dim tabular-nums`}>
              {formatCount(r.addresses)}
            </td>
          </tr>
        );
      })}
      {total !== null && (
        <tr className="border-t border-edge">
          <td className="text-ink-dim">{exchangeTotalLabel(table)}</td>
          <td className="text-right font-bold text-ink-bright tabular-nums">
            {total.heldZat === null ? <Unmeasured /> : zecCell(total.heldZat)}
          </td>
          {whole !== null && <td className={WIDE} />}
          <td
            className={[
              "text-right font-bold tabular-nums",
              total.changeZat === null ? "" : changeInk(total.changeZat),
            ].join(" ")}
          >
            {total.changeZat === null ? <Unmeasured /> : changeCell(total.changeZat)}
          </td>
          <td className={`${WIDE} text-right text-ink-dim tabular-nums`}>
            {formatCount(totalAddresses)}
          </td>
        </tr>
      )}
    </DataTable>
  );
}
