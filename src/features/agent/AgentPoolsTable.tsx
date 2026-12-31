"use client";

import { useState } from "react";
import {
  MINING_POOLS,
  POOL_REST_LABELS,
  poolName,
  rankRows,
  tableTitle,
  type PoolSort,
  type PoolTable,
  type PoolTableRow,
} from "@/domain";
import { DataTable } from "@/components/DataTable";
import Link from "@/components/Link";
import { MiningPoolMark } from "@/components/MiningPoolMark";
import { ShareBar } from "@/components/ShareBar";
import { Unmeasured } from "@/components/Unmeasured";
import { formatCount, formatSharePct } from "@/lib/format";
import { SortHead } from "./SortHead";
import { sortedAs, WIDE, zecCell, type TableSort } from "./table-view";

export interface AgentPoolsTableProps {
  table: PoolTable;
}

/**
 * Who mined the blocks: each named pool, then the blocks no pool is named for, which stay beneath
 * the pools in every order because they are not one miner. A narrow table keeps the figure asked for.
 */
export function AgentPoolsTable({ table }: AgentPoolsTableProps) {
  const asked = table.request.sort;
  const [sort, setSort] = useState<TableSort<PoolSort>>({ by: asked, order: table.request.order });
  const rows = rankRows(
    table.rows,
    (r) => (sort.by === "blocks" ? r.blocks : r.rewardZat),
    sort.order,
  );
  const blocksAt = asked === "blocks" ? "" : WIDE;
  const rewardAt = asked === "reward" ? "" : WIDE;
  const figures = (r: Omit<PoolTableRow, "id">, fill: string) => (
    <>
      <td className={`${blocksAt} text-right tabular-nums`}>{formatCount(r.blocks)}</td>
      <td className="text-ink-dim tabular-nums">
        <span className="flex items-center justify-end gap-3">
          <ShareBar pct={r.pct} className="hidden h-1.5 w-24 @lg:block" fillClassName={fill} />
          <span className="text-right @lg:min-w-12">{formatSharePct(r.pct)}</span>
        </span>
      </td>
      <td className={`${rewardAt} text-right tabular-nums`}>
        {r.rewardZat === null ? <Unmeasured /> : zecCell(r.rewardZat)}
      </td>
    </>
  );
  return (
    <DataTable
      caption={tableTitle(table)}
      density="compact"
      columns={[
        { label: "POOL" },
        {
          label: <SortHead by="blocks" label="BLOCKS" sort={sort} onSort={setSort} />,
          name: "Blocks",
          align: "right",
          className: blocksAt,
          sorted: sortedAs(sort, "blocks"),
        },
        { label: "SHARE", align: "right", name: "Share of all blocks" },
        {
          label: <SortHead by="reward" label="ZEC" sort={sort} onSort={setSort} />,
          name: "Reward in ZEC",
          align: "right",
          className: rewardAt,
          sorted: sortedAs(sort, "reward"),
        },
      ]}
    >
      {rows.map((r) => (
        <tr key={r.id} className="hairline-b last:border-0">
          <td>
            <Link
              href={`/miners/${r.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex w-fit items-center gap-2 font-bold whitespace-nowrap text-ink-bright hover:text-green"
            >
              <span className="inline-flex w-4 shrink-0 justify-center">
                <MiningPoolMark miningPool={MINING_POOLS[r.id]} />
              </span>
              {poolName(r.id)}
            </Link>
          </td>
          {figures(r, "text-green-dim")}
        </tr>
      ))}
      {(table.rest ?? []).map((r) => (
        <tr key={r.kind} className="hairline-b text-ink-dim last:border-0">
          <td>{POOL_REST_LABELS[r.kind]}</td>
          {figures(r, "text-ink-faint")}
        </tr>
      ))}
    </DataTable>
  );
}
