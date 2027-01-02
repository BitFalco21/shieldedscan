import { tableCaveats, tableDays, tableSummary, tableTitle, type ShownTable } from "@/domain";
import { CopyButton } from "@/components/CopyButton";
import { ImageActions } from "@/components/ImageActions";
import Link from "@/components/Link";
import { capitalise } from "@/lib/format";
import { AgentExchangesTable } from "./AgentExchangesTable";
import { AgentLargestTable } from "./AgentLargestTable";
import { AgentPoolsTable } from "./AgentPoolsTable";
import { tableCsv, tablePage } from "./table-view";

export interface AgentTableProps {
  table: ShownTable;
}

function Rows({ table }: AgentTableProps) {
  switch (table.kind) {
    case "exchanges":
      return <AgentExchangesTable table={table} />;
    case "mining-pools":
      return <AgentPoolsTable table={table} />;
    case "largest-transactions":
      return <AgentLargestTable table={table} />;
  }
}

/**
 * A table in Zeno's answer. Every row and every word on it comes from the `table` event's figures
 * and `shown-table.ts`, never from the model, so what it says holds whatever the answer above says.
 * Its columns follow the width it is given, not the window's: the bubble is narrow on a wide screen.
 */
export function AgentTable({ table }: AgentTableProps) {
  const title = tableTitle(table);
  const summary = tableSummary(table);
  const page = tablePage(table);
  return (
    <figure
      aria-label={title}
      className="@container mt-4 rounded-md border border-edge bg-panel text-sm"
    >
      <div className="border-b border-edge-faint px-3 py-2 @lg:px-4">
        <p className="font-bold text-ink-bright">{title}</p>
        {summary !== "" && <p className="mt-0.5 text-xs text-ink-dim">{summary}</p>}
      </div>
      <div className="px-3 pt-2 pb-1 @lg:px-4">
        <Rows table={table} />
      </div>
      <figcaption className="border-t border-edge-faint px-3 py-2 text-xs leading-relaxed text-ink-faint @lg:px-4">
        {[`${capitalise(tableDays(table))}.`, ...tableCaveats(table)].map((line) => (
          // A date wraps whole, never at its hyphens.
          <span key={line}>
            {line.split(/(\d{4}-\d{2}-\d{2})/).map((part, i) =>
              i % 2 === 1 ? (
                <span key={i} className="whitespace-nowrap">
                  {part}
                </span>
              ) : (
                part
              ),
            )}{" "}
          </span>
        ))}
        <span className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <span className="order-last w-full @lg:order-none @lg:w-auto">
            <ImageActions
              name={`shieldedscan-${table.kind}`}
              frame={async () => {
                const { TableSheet } = await import("./share/TableSheet");
                return <TableSheet table={table} />;
              }}
            />
          </span>
          <CopyButton value={tableCsv(table)} label="csv" withLabel="copy csv" />
          {page !== null && (
            // A new tab, as every link out of the conversation: it lives only in this one.
            <Link
              href={page.href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-green hover:underline"
            >
              <span aria-hidden>↗ </span>
              {page.label}
            </Link>
          )}
        </span>
      </figcaption>
    </figure>
  );
}
