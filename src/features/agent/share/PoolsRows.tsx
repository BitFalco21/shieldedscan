import { MINING_POOLS, poolName, rankRows, type PoolTable } from "@/domain";
import { MiningPoolMark } from "@/components/MiningPoolMark";
import { ShareBar } from "@/components/ShareBar";
import { formatCount, formatSharePct } from "@/lib/format";
import { zecCell } from "../table-view";
import { SHEET_ROWS } from "./sheet-view";
import { SheetTable } from "./SheetTable";

export interface PoolsRowsProps {
  table: PoolTable;
}

interface Line {
  blocks: number;
  rewardZat: number | null;
}

/** Several lines as one. A reward nobody could read leaves the sum unknown, never short. */
const sumOf = (lines: readonly Line[]): Line => ({
  blocks: lines.reduce((n, l) => n + l.blocks, 0),
  rewardZat: lines.reduce<number | null>(
    (sum, l) => (sum === null || l.rewardZat === null ? null : sum + l.rewardZat),
    0,
  ),
});

/** Who mined the blocks: the first pools by name, the other pools added up, then the unnamed blocks. */
export function PoolsRows({ table }: PoolsRowsProps) {
  const byReward = table.request.sort === "reward";
  const ranked = rankRows(
    table.rows,
    (r) => (byReward ? r.rewardZat : r.blocks),
    table.request.order,
  );
  const unnamed = table.rest ?? [];
  const room = SHEET_ROWS - Number(unnamed.length > 0);
  const named = ranked.length > room ? ranked.slice(0, room - 1) : ranked;
  const others = ranked.slice(named.length);
  const share = (blocks: number) => (table.blocks === 0 ? 0 : (100 * blocks) / table.blocks);
  // Bars against the longest line shown, so a small field still fills the width.
  const top = Math.max(
    ...[...named, sumOf(others), sumOf(unnamed)].map((l) => share(l.blocks)),
    Number.EPSILON,
  );
  const cells = (l: Line, fill: string) => [
    <ShareBar
      key="bar"
      pct={(100 * share(l.blocks)) / top}
      className="block h-[9px] w-full"
      fillClassName={fill}
    />,
    formatSharePct(share(l.blocks)),
    byReward ? (l.rewardZat === null ? "not read" : zecCell(l.rewardZat)) : formatCount(l.blocks),
  ];
  return (
    <SheetTable
      template="grid-cols-[168px_minmax(0,1fr)_64px_80px]"
      columns={["Pool", "", "Share", byReward ? "ZEC" : "Blocks"]}
      rows={[
        ...named.map((r) => ({
          key: r.id,
          cells: [
            <span key="name" className="flex items-center gap-2">
              <span className="inline-flex w-4 shrink-0 justify-center">
                <MiningPoolMark miningPool={MINING_POOLS[r.id]} />
              </span>
              {poolName(r.id)}
            </span>,
            ...cells(r, "text-green"),
          ],
        })),
        ...(others.length === 0
          ? []
          : [
              {
                key: "others",
                quiet: true,
                cells: [`${others.length} more pools`, ...cells(sumOf(others), "text-green-dim")],
              },
            ]),
        ...(unnamed.length === 0
          ? []
          : [
              {
                key: "unnamed",
                quiet: true,
                cells: ["No pool named", ...cells(sumOf(unnamed), "text-ink-faint")],
              },
            ]),
      ]}
    />
  );
}
