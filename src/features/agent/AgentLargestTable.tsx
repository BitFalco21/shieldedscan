"use client";

import { useState } from "react";
import { tableTitle, utcDayFromSeconds, type LargestTable } from "@/domain";
import { CopyButton } from "@/components/CopyButton";
import { DataTable } from "@/components/DataTable";
import Link from "@/components/Link";
import { formatCount, formatZecAmount, shortHash } from "@/lib/format";
import { WIDE } from "./table-view";

export interface AgentLargestTableProps {
  table: LargestTable;
}

/** Rows shown before the reader asks for the rest. */
const FIRST_ROWS = 10;

const LINK = "text-green hover:underline";

/** The largest transactions, amounts exact. No ranks: two equal amounts would get different ones. */
export function AgentLargestTable({ table }: AgentLargestTableProps) {
  const [all, setAll] = useState(false);
  const more = table.rows.length > FIRST_ROWS;
  return (
    <>
      <DataTable
        caption={tableTitle(table)}
        density="compact"
        columns={[
          { label: "TXID" },
          { label: "ZEC", align: "right" },
          { label: "DAY", align: "right" },
          { label: "BLOCK", align: "right", className: WIDE },
        ]}
      >
        {(all ? table.rows : table.rows.slice(0, FIRST_ROWS)).map((r) => (
          <tr key={r.txid} className="hairline-b last:border-0 @max-lg:text-xs">
            <td className="whitespace-nowrap">
              <Link
                href={`/tx/${r.txid}`}
                title={r.txid}
                target="_blank"
                rel="noopener noreferrer"
                className={LINK}
              >
                {shortHash(r.txid)}
              </Link>
              <span className="hidden @lg:inline">
                <CopyButton value={r.txid} label="transaction ID" />
              </span>
            </td>
            <td className="text-right whitespace-nowrap text-ink-bright tabular-nums">
              {formatZecAmount(r.zat)}
            </td>
            <td className="text-right whitespace-nowrap text-ink-dim tabular-nums">
              {utcDayFromSeconds(r.timestamp)}
            </td>
            <td className={`${WIDE} text-right whitespace-nowrap tabular-nums`}>
              <Link
                href={`/block/${r.height}`}
                target="_blank"
                rel="noopener noreferrer"
                className={LINK}
              >
                {formatCount(r.height)}
              </Link>
            </td>
          </tr>
        ))}
      </DataTable>
      {more && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="my-1 cursor-pointer text-xs text-ink-faint hover:text-green"
        >
          <span aria-hidden className="text-green/50">
            &gt;{" "}
          </span>
          {all ? `show the first ${FIRST_ROWS}` : `show all ${table.rows.length}`}
        </button>
      )}
    </>
  );
}
