import { formatCount, formatSharePct } from "@/lib/format";
import type { LargestMeasure } from "./day-facts";
import { EXCHANGE_NAMES, type ExchangeId } from "./exchange-reserves";
import { MINING_POOLS, type MiningPoolId } from "./mining-pools";

/**
 * A table the agent shows beneath an answer. The model chooses only which table, over which days and
 * in which order; every row is read by the server. It carries ids, numbers, days and txids, and no
 * text but the API's own coverage sentences, so whatever draws it writes every other word from here.
 */

export const TABLE_KINDS = ["exchanges", "mining-pools", "largest-transactions"] as const;
export type TableKind = (typeof TABLE_KINDS)[number];

/** Trailing windows of whole UTC days counting today, the lengths the mining pools are kept for. */
export const TABLE_RANGES = ["7d", "30d", "90d", "1y", "all"] as const;
export type TableRange = (typeof TABLE_RANGES)[number];

export const EXCHANGE_SORTS = ["held", "change"] as const;
export type ExchangeSort = (typeof EXCHANGE_SORTS)[number];
export const POOL_SORTS = ["blocks", "reward"] as const;
export type PoolSort = (typeof POOL_SORTS)[number];
export const TABLE_ORDERS = ["highest", "lowest"] as const;
export type TableOrder = (typeof TABLE_ORDERS)[number];

export const MINING_POOL_IDS = Object.keys(MINING_POOLS) as readonly MiningPoolId[];

export const MAX_TABLES_PER_ANSWER = 2;

/** The days asked for: `from` inclusive, `to` exclusive, each a UTC day or null for open. */
export interface TableWindow {
  /** The trailing window asked for, or null for days given outright. */
  range: TableRange | null;
  from: string | null;
  to: string | null;
}

export interface ExchangeTableRequest extends TableWindow {
  table: "exchanges";
  sort: ExchangeSort;
  order: TableOrder;
  only: ExchangeId[] | null;
}
export interface PoolTableRequest extends TableWindow {
  table: "mining-pools";
  range: TableRange;
  sort: PoolSort;
  order: TableOrder;
  only: MiningPoolId[] | null;
}
export interface LargestTableRequest extends TableWindow {
  table: "largest-transactions";
  by: LargestMeasure;
  rows: number;
}
export type TableRequest = ExchangeTableRequest | PoolTableRequest | LargestTableRequest;

export interface ExchangeTableRow {
  id: ExchangeId;
  /** How many labelled addresses the balance sums. */
  addresses: number;
  /** Null when not known, never when it is none. */
  heldZat: number | null;
  changeZat: number | null;
  /**
   * The first day an address of theirs was used, when that is why a figure is null: before it the
   * exchange cannot be seen, which is neither zero nor a failed read.
   */
  firstSeen: string | null;
}

export interface ExchangeTable {
  v: 1;
  kind: "exchanges";
  request: ExchangeTableRequest;
  closing: { day: string; height: number };
  /** The close the change is measured from. */
  changeFrom: { day: string; height: number };
  /** The closing day is today, so its close is the newest block and not the day's last. */
  unfinished: boolean;
  rows: ExchangeTableRow[];
  /**
   * Null when only some exchanges are shown. Each sum counts only the exchanges that have the figure:
   * one not seen yet at a close is in neither, so how many it covers goes with it.
   */
  total: {
    heldZat: number | null;
    heldCovers: number;
    changeZat: number | null;
    changeCovers: number;
  } | null;
}

export interface PoolTableRow {
  id: MiningPoolId;
  blocks: number;
  /** Share of every block in the window, 0 to 100. */
  pct: number;
  rewardZat: number | null;
}

/** Blocks no pool is named for, by why. */
export const POOL_REST_KINDS = [
  "unattributed",
  "unnamed-shielded",
  "no-address",
  "unrecorded",
] as const;
export type PoolRestKind = (typeof POOL_REST_KINDS)[number];

export interface PoolTable {
  v: 1;
  kind: "mining-pools";
  request: PoolTableRequest;
  fromDay: string;
  toDay: string;
  unfinished: boolean;
  /** Every block in the window, the denominator of every share. */
  blocks: number;
  /** Fewer computed than expected means blocks are missing from every row. */
  days: { computed: number; expected: number };
  rows: PoolTableRow[];
  /** Null when only some pools are shown. */
  rest: { kind: PoolRestKind; blocks: number; pct: number; rewardZat: number | null }[] | null;
}

export const LARGEST_TX_KINDS = ["transparent", "mixed", "fullyShielded"] as const;
export type LargestTxKind = (typeof LARGEST_TX_KINDS)[number];

export interface LargestTable {
  v: 1;
  kind: "largest-transactions";
  request: LargestTableRequest;
  /** The API's own sentences on which days are missing or counted only in part. */
  coverage: string[];
  rows: { txid: string; zat: number; txKind: LargestTxKind; height: number; timestamp: number }[];
  /** More transactions carry the last row's amount than are shown. */
  tiedAtEnd: boolean;
  /** How many transactions in the window have such an amount. */
  counted: number;
  /** How many have one that cannot be stated. */
  unmeasured: number;
}

export type ShownTable = ExchangeTable | PoolTable | LargestTable;

/** One key per distinct table: a range and the same days written out are one table. */
export const tableKey = (t: ShownTable): string =>
  JSON.stringify({ ...t.request, range: undefined });

const LARGEST_TITLES: Readonly<Record<LargestMeasure, string>> = {
  transparent: "Largest transactions by transparent amount",
  shielding: "Largest shieldings",
  unshielding: "Largest unshieldings",
  migration: "Largest moves between shielded pools",
};

export const POOL_REST_LABELS: Readonly<Record<PoolRestKind, string>> = {
  unattributed: "Addresses no pool is named for",
  "unnamed-shielded": "Shielded coinbases naming no pool",
  "no-address": "Paid to a bare public key",
  unrecorded: "Coinbase not recorded",
};

export function tableTitle(t: ShownTable): string {
  switch (t.kind) {
    case "exchanges":
      return "ZEC on exchanges' labelled addresses";
    case "mining-pools":
      return "Blocks by mining pool";
    case "largest-transactions":
      return LARGEST_TITLES[t.request.by];
  }
}

const SORT_WORDS = { held: "balance", change: "change", blocks: "blocks", reward: "reward" };

/** The day before a UTC day, for an exclusive end written as the last day it covers. */
function dayBefore(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

/** "; only the 2 pools asked for". Not "of 15": most pools of that count found no block lately. */
const some = (t: ExchangeTable | PoolTable, one: string, many: string): string =>
  t.request.only === null
    ? ""
    : `; only the ${t.rows.length === 1 ? one : `${t.rows.length} ${many}`} asked for`;

/** What the table covers: the exact days, never only "30d". */
export function tableDays(t: ShownTable, lasting = false): string {
  const unfinished = "unfinished" in t && t.unfinished;
  const soFar = !unfinished ? "" : lasting ? ", read before the day ended" : ", today so far";
  switch (t.kind) {
    case "exchanges":
      return `balance ${unfinished && lasting ? "on" : "at the close of"} ${t.closing.day} (block ${formatCount(t.closing.height)}${soFar}), change since the close of ${t.changeFrom.day}${some(t, "exchange", "exchanges")}`;
    case "mining-pools":
      return `${t.fromDay} to ${t.toDay}${soFar}${some(t, "pool", "pools")}`;
    case "largest-transactions": {
      const { from, to } = t.request;
      const days =
        to !== null
          ? `${from ?? "launch"} to ${dayBefore(to)}`
          : from === null
            ? "all of history"
            : `since ${from}`;
      return `${days}; ${formatCount(t.rows.length)} of ${formatCount(t.counted)}`;
    }
  }
}

/** The days and the order asked for. A reader can reorder the table, so a page prints the days alone. */
export function tableCaption(t: ShownTable): string {
  return t.kind === "largest-transactions"
    ? tableDays(t)
    : `${tableDays(t)}; ordered by ${SORT_WORDS[t.request.sort]}, ${t.request.order} first`;
}

/** Rows by one figure. An unknown figure is never ranked as a small one: it goes last either way. */
export function rankRows<T>(
  rows: readonly T[],
  of: (row: T) => number | null,
  order: TableOrder,
): T[] {
  return [...rows].sort((a, b) => {
    const x = of(a);
    const y = of(b);
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return order === "highest" ? y - x : x - y;
  });
}

/**
 * The day an exchange was first seen, for each null figure that is null because it was not seen yet;
 * null where the figure was simply not read.
 */
export function exchangeUnseen(
  r: ExchangeTableRow,
  closingDay: string,
): { held: string | null; change: string | null } {
  return {
    // Seen by the closing day, a missing balance is one we have not read, whenever it was first seen.
    held:
      r.heldZat === null && r.firstSeen !== null && r.firstSeen > closingDay ? r.firstSeen : null,
    change: r.changeZat === null ? r.firstSeen : null,
  };
}

const NO_TOTAL = { heldZat: null, heldCovers: 0, changeZat: null, changeCovers: 0 };

/** Only what a figure would be wrong without. */
export function tableCaveats(t: ShownTable): string[] {
  switch (t.kind) {
    case "exchanges": {
      const all = t.rows.length;
      const { heldZat, heldCovers, changeZat, changeCovers } = t.total ?? NO_TOTAL;
      const held = heldZat !== null && heldCovers < all;
      const change = changeZat !== null && changeCovers < all;
      const covers = (what: string, n: number) => `${what} ${n} of the ${all} exchanges.`;
      return [
        "Labelled addresses only; an exchange's other wallets are not counted.",
        ...(held && change && heldCovers === changeCovers
          ? [covers("The totals cover", heldCovers)]
          : [
              ...(held ? [covers("The total balance covers", heldCovers)] : []),
              ...(change ? [covers("The total change covers", changeCovers)] : []),
            ]),
      ];
    }
    case "mining-pools":
      return [
        "A pool's share is a minimum: some of the unnamed blocks may be its own.",
        ...(t.request.only === null && t.request.order === "lowest"
          ? ["A pool that found no block in these days is not listed."]
          : []),
        ...(t.days.computed < t.days.expected
          ? [`Only ${t.days.computed} of the ${t.days.expected} days are counted.`]
          : []),
      ];
    case "largest-transactions":
      return [
        t.request.by === "transparent"
          ? "What a transaction paid to transparent outputs, its change included, or what it spent from them when it paid none; coinbases left out."
          : "The public amounts only; what moves inside a pool is encrypted.",
        ...t.coverage,
        ...(t.tiedAtEnd ? ["More transactions share the last amount shown."] : []),
        ...(t.unmeasured > 0
          ? [
              `${formatCount(t.unmeasured)} more ${t.unmeasured === 1 ? "has" : "have"} an amount that cannot be stated.`,
            ]
          : []),
      ];
  }
}

/** The total row's name: "All 8", or "6 of 8" when its balance sums fewer. */
export function exchangeTotalLabel(t: ExchangeTable): string {
  const all = t.rows.length;
  // A sum that is not known is still the sum of all of them.
  const covers = t.total == null || t.total.heldZat === null ? all : t.total.heldCovers;
  return covers === all ? `All ${all}` : `${covers} of ${all}`;
}

export const exchangeName = (id: ExchangeId): string => EXCHANGE_NAMES[id];
export const poolName = (id: MiningPoolId): string => MINING_POOLS[id].name;

/**
 * The comparison a sentence about the table reaches for, worked out from its rows. Printed with the
 * table, so it is right there whatever the sentence says; empty when there is nothing to compare.
 */
export function tableSummary(t: ShownTable): string {
  switch (t.kind) {
    case "exchanges": {
      const changes = t.rows.flatMap((r) => (r.changeZat === null ? [] : [r.changeZat]));
      const flat = changes.filter((z) => z === 0).length;
      const unknown = t.rows.length - changes.length;
      return `${[
        `${changes.filter((z) => z > 0).length} rose`,
        `${changes.filter((z) => z < 0).length} fell`,
        ...(flat === 0 ? [] : [`${flat} did not change`]),
        ...(unknown === 0 ? [] : [`${unknown} with no change to state`]),
      ].join(", ")}.`;
    }
    case "mining-pools": {
      const [a, b] = [...t.rows].sort((x, y) => y.blocks - x.blocks);
      return a === undefined || b === undefined || t.request.only !== null
        ? ""
        : `The two pools with the most blocks, ${poolName(a.id)} and ${poolName(b.id)}, found ${formatSharePct(a.pct + b.pct)} of them.`;
    }
    case "largest-transactions": {
      const [a, b] = t.rows;
      if (a === undefined || b === undefined || b.zat === 0) return "";
      const times = a.zat / b.zat;
      return times < 1.05
        ? "The first two are about the same size."
        : `The largest is ${times.toFixed(1)} times the second.`;
    }
  }
}
