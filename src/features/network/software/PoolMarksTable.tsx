import { MINING_POOLS, type BlockMarks, type MiningPoolId } from "@/domain";
import { ClientMark } from "@/components/ClientMark";
import { DataTable } from "@/components/DataTable";
import { MiningPoolMark } from "@/components/MiningPoolMark";
import { Panel } from "@/components/Panel";
import { formatCount } from "@/lib/format";
import { netPct } from "../net-format";
import { blockMarkPoolName } from "./client-format";
import { MarkSplit } from "./MarkSplit";

export interface PoolMarksTableProps {
  marks: BlockMarks;
}

const isReviewed = (pool: string): pool is MiningPoolId => pool in MINING_POOLS;

/** A share of one row's own blocks; faint when nothing carried that mark. */
function MarkCell({ n, of }: { n: number; of: number }) {
  return (
    <td
      className={`hidden text-right tabular-nums sm:table-cell ${n === 0 ? "text-ink-faint" : ""}`}
    >
      {netPct(n, of)}
    </td>
  );
}

/**
 * The last seven days' blocks per mining pool, split by the mark in each coinbase. A pool is named
 * only by its reviewed payout address; a shielded coinbase has none and is one row, the other
 * transparent payouts another. The same table on every client's page: it is the network's split.
 */
export function PoolMarksTable({ marks }: PoolMarksTableProps) {
  const total = marks.totals.blocks;
  const rows = [
    // Pools first, an id this build does not know included under its own id, so the rows always
    // sum to the totals; then the two rows that are not pools.
    ...marks.pools.filter((p) => p.pool !== "shielded" && p.pool !== "unattributed"),
    ...marks.pools.filter((p) => p.pool === "shielded"),
    ...marks.pools.filter((p) => p.pool === "unattributed"),
  ];
  return (
    <Panel title="what mining pools build on">
      <p className="mb-3 max-w-[74ch] text-xs text-ink-dim">
        Last {marks.windowDays} days, each pool&apos;s blocks by the mark in its coinbase. The mark
        says what built the block template; a pool can strip it.
      </p>
      <DataTable
        caption="Blocks per mining pool by coinbase mark, last seven days"
        density="compact"
        columns={[
          { label: "pool" },
          { label: "blocks", align: "right" },
          { label: "share", align: "right", className: "hidden sm:table-cell" },
          { label: "node mark" },
          {
            label: (
              <span className="inline-flex items-center gap-1.5">
                <ClientMark client="Zakura" size={12} />
                zakura
              </span>
            ),
            align: "right",
            className: "hidden sm:table-cell",
          },
          {
            label: (
              <span className="inline-flex items-center gap-1.5">
                <ClientMark client="Zebra" size={12} />
                zebra
              </span>
            ),
            align: "right",
            className: "hidden sm:table-cell",
          },
          { label: "none", align: "right", className: "hidden sm:table-cell" },
        ]}
      >
        {rows.map((p) => (
          <tr key={p.pool}>
            <td>
              <span className="inline-flex items-center gap-2 whitespace-nowrap">
                {isReviewed(p.pool) ? (
                  <MiningPoolMark miningPool={MINING_POOLS[p.pool]} />
                ) : (
                  <span
                    aria-hidden
                    className="inline-block h-4 w-4 shrink-0 rounded-sm border border-dashed border-edge-faint"
                  />
                )}
                <span className={isReviewed(p.pool) ? "" : "text-ink-dim"}>
                  {blockMarkPoolName(p.pool)}
                </span>
              </span>
            </td>
            <td className="text-right tabular-nums">{formatCount(p.blocks)}</td>
            <td className="hidden text-right tabular-nums sm:table-cell">
              {netPct(p.blocks, total)}
            </td>
            <td className="w-[28%]">
              <MarkSplit counts={p} />
            </td>
            <MarkCell n={p.zakura} of={p.blocks} />
            <MarkCell n={p.zebra} of={p.blocks} />
            <MarkCell n={p.none} of={p.blocks} />
          </tr>
        ))}
      </DataTable>
      <MarkLegend />
    </Panel>
  );
}

/** The three marks' swatches, under both mark tables. */
function MarkLegend() {
  return (
    <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-dim">
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="mark-zakura inline-block h-2.5 w-2.5 bg-current" />
        🌸 Zakura
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="mark-zebra inline-block h-2.5 w-2.5 bg-current" />
        🦓 Zebra
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="mark-none inline-block h-2.5 w-2.5 bg-current" />
        no mark
      </li>
    </ul>
  );
}
