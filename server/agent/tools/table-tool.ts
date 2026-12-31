import {
  EXCHANGES,
  exchangeName,
  isOneOf,
  LARGEST_TX_KINDS,
  MINING_POOL_IDS,
  POOL_REST_LABELS,
  poolName,
  tableCaption,
  tableCaveats,
  tableTitle,
  type ExchangeTable,
  type ExchangeTableRequest,
  type ExchangeTableRow,
  type LargestTable,
  type LargestTableRequest,
  type PoolRestKind,
  type PoolTable,
  type PoolTableRequest,
  type PoolTableRow,
  type ShownTable,
  type TableOrder,
  type TableRequest,
  utcDayFromMs,
} from "@/domain";
import { formatCount, formatSharePct, formatZec, formatZecBalance } from "@/lib/format";
import { V1_LARGEST_PATH } from "../../v1/day-facts";
import { V1_EXCHANGE_RESERVES_PATH } from "../../v1/exchange-reserves";
import { V1_MINING_POOLS_PATH } from "../../v1/mining-pools";
import { asRecord, NOT_JSON, parseJson } from "./json";
import { DATA_NOTICE } from "./notes";
import type { TableRefusal } from "./table-refusal";

/**
 * `make_table`'s work once its arguments are valid: one public read, its rows ordered, and the same
 * rows handed to the model already formatted. A body that is not what was asked for, or that does
 * not add up, is refused: no table is better than one under the wrong label.
 */

export type TableReader = (path: string) => Promise<{ status: number; body: string }>;

export interface TableOutcome {
  table: ShownTable;
  content: string;
  /** What `sourceLinkFor` turns into the page that publishes these figures. */
  source: string;
}

/** The exchanges table's citation: its route has none of its own, and /exchanges prints the figures. */
export const EXCHANGE_TABLE_SOURCE = "table:exchanges";

const UNAVAILABLE: TableRefusal = {
  reason: "unavailable",
  message: "those figures could not be read just now — say so, and give none in their place",
};

type Json = Record<string, unknown>;

/** Thrown by the readers below on a field that is not what it must be; caught as a failed read. */
class Malformed extends Error {}

const obj = (v: unknown): Json => {
  const r = asRecord(v);
  if (r === null) throw new Malformed();
  return r;
};
const list = (v: unknown): unknown[] => {
  if (!Array.isArray(v)) throw new Malformed();
  return v;
};
const num = (v: unknown): number => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Malformed();
  return v;
};
const str = (v: unknown): string => {
  if (typeof v !== "string") throw new Malformed();
  return v;
};
/** An amount's zatoshi, or null where the API says null. A missing field is malformed, not null. */
const zat = (v: unknown): number | null => (v === null ? null : num(obj(v).zat));

export async function buildTable(
  req: TableRequest,
  read: TableReader,
  nowMs: number,
): Promise<TableOutcome | TableRefusal> {
  const path = pathFor(req);
  const res = await read(path);
  if (res.status < 200 || res.status >= 300) return UNAVAILABLE;
  const parsed = parseJson(res.body);
  if (parsed === NOT_JSON) return UNAVAILABLE;
  try {
    const body = obj(parsed);
    if (!echoes(body, path)) return UNAVAILABLE;
    const today = utcDayFromMs(nowMs);
    const table =
      req.table === "exchanges"
        ? exchangeTable(req, body, today)
        : req.table === "mining-pools"
          ? poolTable(req, body, today)
          : largestTable(req, body);
    if ("reason" in table) return table;
    const notes = list(obj(body.coverage).notes).map(str);
    return {
      table,
      content: modelContent(table, notes, nowMs),
      source: req.table === "exchanges" ? EXCHANGE_TABLE_SOURCE : `GET ${path}`,
    };
  } catch (error) {
    if (error instanceof Malformed) return UNAVAILABLE;
    throw error;
  }
}

function pathFor(req: TableRequest): string {
  const query = new URLSearchParams();
  if (req.table === "mining-pools") {
    query.set("window", req.range);
    return `${V1_MINING_POOLS_PATH}?${query}`;
  }
  if (req.table === "largest-transactions") query.set("by", req.by);
  if (req.from !== null) query.set("from", req.from);
  if (req.to !== null) query.set("to", req.to);
  if (req.table === "exchanges") {
    query.set("interval", "month");
    return `${V1_EXCHANGE_RESERVES_PATH}?${query}`;
  }
  query.set("limit", String(req.rows));
  return `${V1_LARGEST_PATH}?${query}`;
}

/** Whether the body answers the query asked: an API that ignored a parameter answers another one. */
function echoes(body: Json, path: string): boolean {
  const asked = new URLSearchParams(path.split("?")[1]);
  const query = obj(body.query);
  const keys = new Set([...asked.keys(), ...(path.startsWith(V1_MINING_POOLS_PATH) ? [] : DAYS)]);
  return [...keys].every((k) => String(query[k] ?? null) === (asked.get(k) ?? "null"));
}
const DAYS = ["from", "to"];

/** Rows by one figure. An unknown figure is never ranked as a small one: it goes last either way. */
function ranked<T>(rows: readonly T[], of: (row: T) => number | null, order: TableOrder): T[] {
  return [...rows].sort((a, b) => {
    const x = of(a);
    const y = of(b);
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return order === "highest" ? y - x : x - y;
  });
}

function exchangeTable(
  req: ExchangeTableRequest,
  body: Json,
  today: string,
): ExchangeTable | TableRefusal {
  const data = obj(body.data);
  const last = list(data.points).at(-1);
  if (last === undefined || data.change === null) {
    const seen = list(body.exchanges).flatMap((e) => obj(e).firstActive ?? []);
    const before = req.to !== null && seen.every((day) => str(day) >= req.to!);
    return {
      reason: "no-data",
      message: before
        ? "no address labelled as an exchange's had been used by then, so nothing is known of their balances in that window — say so, and never say zero"
        : "no day of that window is counted yet — say so, and give no figure",
    };
  }
  const point = obj(last);
  const closing = close(point.closing);
  const held = obj(point.exchanges);
  const change = obj(data.change);
  const changeFrom = close(change.from);
  // The change and the balance must end at the same close to stand in one row.
  if (close(change.to).height !== closing.height) throw new Malformed();
  const changes = obj(change.exchanges);

  const all = list(body.exchanges).map((e): ExchangeTableRow => {
    const x = obj(e);
    const id = str(x.id);
    if (!isOneOf(EXCHANGES, id)) throw new Malformed();
    const first = x.firstActive === null ? null : str(x.firstActive);
    return {
      id,
      addresses: num(x.addresses),
      heldZat: zat(held[id]),
      changeZat: zat(changes[id]),
      firstSeen: first !== null && first > changeFrom.day ? first : null,
    };
  });
  if (all.length !== EXCHANGES.length) throw new Malformed();
  const only = req.only;
  const rows = ranked(
    only === null ? all : all.filter((r) => only.includes(r.id)),
    (r) => (req.sort === "held" ? r.heldZat : r.changeZat),
    req.order,
  );
  return {
    v: 1,
    kind: "exchanges",
    request: req,
    closing,
    changeFrom,
    unfinished: closing.day === today,
    rows,
    total:
      only === null
        ? {
            heldZat: zat(point.total),
            changeZat: zat(change.total),
            changeCovers: rows.filter((r) => r.changeZat !== null).length,
          }
        : null,
  };
}

function close(v: unknown): { day: string; height: number } {
  const c = obj(v);
  return { day: str(c.day), height: num(c.height) };
}

function poolTable(req: PoolTableRequest, body: Json, today: string): PoolTable | TableRefusal {
  const data = obj(body.data);
  const window = obj(data.window);
  const blocks = num(data.blocks);
  if (blocks === 0) return UNAVAILABLE;
  const kinds = obj(data.byKind);
  const pct = (n: number) => (100 * n) / blocks;
  const pools = list(data.pools).map((p): PoolTableRow => {
    const x = obj(p);
    const id = str(x.id);
    if (!isOneOf(MINING_POOL_IDS, id)) throw new Malformed();
    const n = num(x.blocks);
    return { id, blocks: n, pct: pct(n), rewardZat: zat(x.reward) };
  });
  const rest = (kind: PoolRestKind, v: unknown, rewardZat: number | null) => {
    const n = num(obj(v).blocks);
    return { kind, blocks: n, pct: pct(n), rewardZat };
  };
  const unnamed = [
    rest("unattributed", data.unattributed, zat(obj(data.unattributed).reward)),
    rest(
      "unnamed-shielded",
      data.unnamedShieldedCoinbase,
      zat(obj(data.unnamedShieldedCoinbase).reward),
    ),
    // The API states no reward for these two.
    rest("no-address", kinds.noAddress, null),
    rest("unrecorded", kinds.unrecorded, null),
  ];
  // Every block is in exactly one row, or the shares are not shares of the whole.
  if ([...pools, ...unnamed].reduce((sum, r) => sum + r.blocks, 0) !== blocks) {
    throw new Malformed();
  }
  const days = { computed: num(window.daysComputed), expected: num(window.daysExpected) };
  const only = req.only;
  // A pool the API does not list found no block, once every day has been counted.
  const asked =
    only === null
      ? pools
      : only.flatMap((id) => {
          const found = pools.find((p) => p.id === id);
          if (found !== undefined) return [found];
          return days.computed === days.expected ? [{ id, blocks: 0, pct: 0, rewardZat: 0 }] : [];
        });
  if (only !== null && asked.length !== only.length) return UNAVAILABLE;
  const toDay = str(window.toDay);
  return {
    v: 1,
    kind: "mining-pools",
    request: req,
    fromDay: str(window.fromDay),
    toDay,
    unfinished: toDay === today,
    blocks,
    days,
    rows: ranked(asked, (r) => (req.sort === "blocks" ? r.blocks : r.rewardZat), req.order),
    rest: only === null ? unnamed.filter((r) => r.blocks > 0) : null,
  };
}

function largestTable(req: LargestTableRequest, body: Json): LargestTable | TableRefusal {
  const data = obj(body.data);
  const coverage = list(obj(body.coverage).notes).map(str);
  const counts = obj(data.counts);
  const rows = list(data.transactions).map((t) => {
    const x = obj(t);
    const txKind = str(x.kind);
    if (!isOneOf(LARGEST_TX_KINDS, txKind)) throw new Malformed();
    return {
      txid: str(x.txid),
      zat: num(obj(x.value).zat),
      txKind,
      height: num(x.height),
      timestamp: num(x.timestamp),
    };
  });
  if (rows.length === 0) {
    return { reason: "no-data", message: "there is no such transaction in that window — say so" };
  }
  if (typeof data.tiedAtEnd !== "boolean") throw new Malformed();
  return {
    v: 1,
    kind: "largest-transactions",
    request: req,
    coverage,
    rows,
    tiedAtEnd: data.tiedAtEnd,
    counted: num(counts.transactions),
    unmeasured: num(counts.unmeasured),
  };
}

// ------------------------------------------------------------------------- what the model reads

const UNKNOWN = "unavailable";
const TX_KIND_WORDS = {
  transparent: "transparent",
  mixed: "mixed",
  fullyShielded: "fully shielded",
} as const;

const signed = (zats: number): string =>
  zats === 0 ? "no change" : `${zats > 0 ? "+" : "−"}${formatZecBalance(Math.abs(zats))}`;
const amount = (zats: number | null): string => (zats === null ? UNKNOWN : formatZecBalance(zats));

function exchangeCells(r: ExchangeTableRow, closingDay: string): Record<string, string> {
  const unseen = r.firstSeen === null ? UNKNOWN : `first seen ${r.firstSeen}`;
  // Seen by the closing day, a missing balance is one we have not read, whenever it was first seen.
  const noBalance = r.firstSeen !== null && r.firstSeen > closingDay ? unseen : UNKNOWN;
  return {
    exchange: exchangeName(r.id),
    held: r.heldZat === null ? noBalance : formatZecBalance(r.heldZat),
    change: r.changeZat === null ? unseen : signed(r.changeZat),
  };
}

function rowsForModel(t: ShownTable): Record<string, string>[] {
  switch (t.kind) {
    case "exchanges":
      return [
        ...t.rows.map((r) => exchangeCells(r, t.closing.day)),
        ...(t.total === null
          ? []
          : [
              {
                exchange: `All ${t.rows.length}`,
                held: amount(t.total.heldZat),
                change:
                  t.total.changeZat === null
                    ? UNKNOWN
                    : `${signed(t.total.changeZat)} over ${t.total.changeCovers} of them`,
              },
            ]),
      ];
    case "mining-pools": {
      const cells = (label: string, r: Omit<PoolTableRow, "id">) => ({
        pool: label,
        blocks: formatCount(r.blocks),
        share: formatSharePct(r.pct),
        reward: amount(r.rewardZat),
      });
      return [
        ...t.rows.map((r) => cells(poolName(r.id), r)),
        ...(t.rest ?? []).map((r) => cells(POOL_REST_LABELS[r.kind], r)),
        { pool: "Every block in the window", blocks: formatCount(t.blocks) },
      ];
    }
    case "largest-transactions":
      return t.rows.map((r) => ({
        amount: formatZec(r.zat),
        day: utcDayFromMs(r.timestamp * 1000),
        block: String(r.height),
        kind: TX_KIND_WORDS[r.txKind],
        txid: r.txid,
      }));
  }
}

/** The comparisons a sentence about the table reaches for, worked out here so none is guessed. */
function finishedFacts(t: ShownTable): string[] {
  switch (t.kind) {
    case "exchanges": {
      const changes = t.rows.flatMap((r) => (r.changeZat === null ? [] : [r.changeZat]));
      const n = (keep: (z: number) => boolean) => changes.filter(keep).length;
      const flat = n((z) => z === 0);
      const unknown = t.rows.length - changes.length;
      return [
        `Over these days ${n((z) => z > 0)} rose and ${n((z) => z < 0)} fell${flat === 0 ? "" : `, ${flat} did not change`}${unknown === 0 ? "" : `, ${unknown} have no change to state`}.`,
      ];
    }
    case "mining-pools": {
      const [a, b] = ranked(t.rows, (r) => r.blocks, "highest");
      return a === undefined || b === undefined || t.request.only !== null
        ? []
        : [
            `${poolName(a.id)} and ${poolName(b.id)}, the two with the most blocks, found ${formatSharePct(a.pct + b.pct)} of them together.`,
          ];
    }
    case "largest-transactions": {
      const [a, b] = t.rows;
      return a === undefined || b === undefined || b.zat === 0
        ? []
        : [
            a.zat / b.zat < 1.05
              ? "The first two are about the same size."
              : `The largest is ${(a.zat / b.zat).toFixed(1)} times the second.`,
          ];
    }
  }
}

function modelContent(t: ShownTable, coverage: readonly string[], nowMs: number): string {
  const note = [
    `The reader sees this table beneath your answer: ${tableTitle(t)}, ${tableCaption(t)}.`,
    ...tableCaveats(t),
    // The largest carry these in the table itself.
    ...(t.kind === "largest-transactions" ? [] : coverage),
    ...finishedFacts(t),
    "Answer in one to three sentences: what it shows, and the caveat that matters. Quote figures only from these rows, and never repeat the rows as a table or a list. It is not carried into later turns: to show it again, call make_table again.",
  ].join(" ");
  const rows = JSON.stringify(rowsForModel(t), null, 1).replace(/</g, "\\u003c");
  return `<note source="table">\n${note}\n</note>\n<data source="table" retrieved-at="${new Date(nowMs).toISOString()}">\n${DATA_NOTICE}\n${rows}\n</data>`;
}
