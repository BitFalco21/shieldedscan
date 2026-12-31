import {
  exchangeName,
  MAX_TABLES_PER_ANSWER,
  POOL_REST_LABELS,
  poolName,
  tableKey,
  utcDayFromSeconds,
  ZATS_PER_ZEC,
  type ShownTable,
  type TableOrder,
} from "@/domain";
import { formatZecBalance } from "@/lib/format";
import { coinTicker } from "@/lib/network";

/**
 * How a Zeno table is presented: the page it links to, the text it copies, and the figures' form.
 * Pure, so the components stay layout.
 */

/** An answer's tables with one more off the stream: deduped and capped here as on the server. */
export function withTable(tables: readonly ShownTable[], table: ShownTable): ShownTable[] {
  if (tables.some((t) => tableKey(t) === tableKey(table))) return [...tables];
  return [...tables, table].slice(0, MAX_TABLES_PER_ANSWER);
}

/** Classes for a column a narrow conversation drops: the bubble, a phone, the learning drawer. */
export const WIDE = "hidden @lg:table-cell";

export interface TableSort<By extends string> {
  by: By;
  order: TableOrder;
}

/** The order after a press on a column's header: that column, largest first, then turned round. */
export function nextSort<By extends string>(now: TableSort<By>, by: By): TableSort<By> {
  return { by, order: now.by === by && now.order === "highest" ? "lowest" : "highest" };
}

/** What a header tells a screen reader about the rows' order. */
export function sortedAs<By extends string>(
  sort: TableSort<By>,
  by: By,
): "ascending" | "descending" | undefined {
  if (sort.by !== by) return undefined;
  return sort.order === "highest" ? "descending" : "ascending";
}

/** A balance without its ticker, for a column that names it: whole ZEC, exact below one. */
export const zecCell = (zat: number): string =>
  formatZecBalance(zat).slice(0, -` ${coinTicker}`.length);

/** A change with its sign; a plain 0 when nothing moved. */
export function changeCell(zat: number): string {
  return zat === 0 ? "0" : `${zat > 0 ? "+" : "−"}${zecCell(Math.abs(zat))}`;
}

/**
 * The page of this site on the table's subject; the largest transactions have none. `/miners` counts
 * the same days for the same window. `/exchanges` counts its windows from another day, so no window
 * is named there.
 */
export function tablePage(t: ShownTable): { href: string; label: string } | null {
  switch (t.kind) {
    case "exchanges":
      return { href: "/exchanges", label: "/exchanges" };
    case "mining-pools":
      return { href: `/miners?window=${t.request.range}`, label: "/miners" };
    case "largest-transactions":
      return null;
  }
}

/** Exact, with a plain minus, for a spreadsheet; empty where the figure is not known. */
const csvZec = (zat: number | null): string =>
  zat === null ? "" : (zat / ZATS_PER_ZEC).toFixed(8);

/** The rows as CSV: exact amounts, and in the headers the days and blocks they are read at. */
export function tableCsv(t: ShownTable): string {
  const lines = (rows: (string | number)[][]) => rows.map((r) => r.join(",")).join("\n");
  switch (t.kind) {
    case "exchanges":
      return lines([
        [
          "exchange",
          `zec_${t.closing.day}_block_${t.closing.height}`,
          `change_since_${t.changeFrom.day}_block_${t.changeFrom.height}`,
          "addresses",
        ],
        ...t.rows.map((r) => [
          exchangeName(r.id),
          csvZec(r.heldZat),
          csvZec(r.changeZat),
          r.addresses,
        ]),
      ]);
    case "mining-pools":
      return lines([
        [
          "pool",
          `blocks_${t.fromDay}_to_${t.toDay}${t.unfinished ? "_so_far" : ""}`,
          "share_pct",
          "reward_zec",
        ],
        ...[
          ...t.rows.map((r) => ({ ...r, name: poolName(r.id) })),
          ...(t.rest ?? []).map((r) => ({ ...r, name: POOL_REST_LABELS[r.kind] })),
        ].map((r) => [r.name, r.blocks, r.pct.toFixed(4), csvZec(r.rewardZat)]),
      ]);
    case "largest-transactions":
      return lines([
        ["txid", "zec", "day", "block"],
        ...t.rows.map((r) => [r.txid, csvZec(r.zat), utcDayFromSeconds(r.timestamp), r.height]),
      ]);
  }
}
