import { LARGEST_MEASURES } from "./day-facts";
import { EXCHANGES } from "./exchange-reserves";
import { isOneOf } from "./closed-set";
import { parseUtcDayStart } from "./list";
import {
  EXCHANGE_SORTS,
  LARGEST_TX_KINDS,
  MINING_POOL_IDS,
  POOL_REST_KINDS,
  POOL_SORTS,
  TABLE_ORDERS,
  TABLE_RANGES,
  type ExchangeTable,
  type LargestTable,
  type PoolTable,
  type ShownTable,
  type TableWindow,
} from "./shown-table";

/**
 * A table off the wire, or null for anything that is not exactly one. Strict on purpose, as
 * `parsePlottedChart` is: a payload we do not understand is dropped whole, because a half-drawn table
 * would put on the page a figure nobody read.
 */
export function parseShownTable(raw: unknown): ShownTable | null {
  try {
    const t = obj(raw);
    if (t.v !== 1) return null;
    switch (t.kind) {
      case "exchanges":
        return exchanges(t);
      case "mining-pools":
        return pools(t);
      case "largest-transactions":
        return largest(t);
      default:
        return null;
    }
  } catch (error) {
    if (error instanceof Malformed) return null;
    throw error;
  }
}

type Json = Record<string, unknown>;

/** Thrown by the readers below on a field that is not what it must be. */
class Malformed extends Error {}

function must(ok: boolean): asserts ok {
  if (!ok) throw new Malformed();
}

/** More rows than any table has: the longest list of the largest transactions. */
const MAX_ROWS = 100;
const MAX_NOTES = 10;
const MAX_NOTE_LENGTH = 500;

const obj = (v: unknown): Json => {
  must(typeof v === "object" && v !== null && !Array.isArray(v));
  return v as Json;
};
const list = (v: unknown): unknown[] => {
  must(Array.isArray(v) && v.length <= MAX_ROWS);
  return v as unknown[];
};
const flag = (v: unknown): boolean => {
  must(typeof v === "boolean");
  return v as boolean;
};
const whole = (v: unknown): number => {
  must(typeof v === "number" && Number.isSafeInteger(v));
  return v as number;
};
const count = (v: unknown): number => {
  must(whole(v) >= 0);
  return v as number;
};
/** A unix second a date can be made of. */
const seconds = (v: unknown): number => {
  must(count(v) < 1e11);
  return v as number;
};
const pct = (v: unknown): number => {
  must(typeof v === "number" && v >= 0 && v <= 100);
  return v as number;
};
const day = (v: unknown): string => {
  must(typeof v === "string" && parseUtcDayStart(v) !== null);
  return v as string;
};
const among = <T extends string>(all: readonly T[], v: unknown): T => {
  must(typeof v === "string" && isOneOf(all, v));
  return v as T;
};
const orNull = <T>(v: unknown, read: (v: unknown) => T): T | null => (v === null ? null : read(v));
const distinct = <T>(all: T[]): T[] => {
  must(new Set(all).size === all.length);
  return all;
};
const only = <T extends string>(all: readonly T[], v: unknown): T[] | null =>
  orNull(v, (ids) => distinct(list(ids).map((id) => among(all, id))));

const window = (r: Json): TableWindow => ({
  range: orNull(r.range, (v) => among(TABLE_RANGES, v)),
  from: orNull(r.from, day),
  to: orNull(r.to, day),
});

function exchanges(t: Json): ExchangeTable {
  const r = obj(t.request);
  must(r.table === "exchanges");
  const close = (v: unknown) => ({ day: day(obj(v).day), height: count(obj(v).height) });
  const rows = list(t.rows).map((row) => {
    const x = obj(row);
    return {
      id: among(EXCHANGES, x.id),
      addresses: count(x.addresses),
      heldZat: orNull(x.heldZat, count),
      changeZat: orNull(x.changeZat, whole),
      firstSeen: orNull(x.firstSeen, day),
    };
  });
  must(rows.length > 0);
  distinct(rows.map((x) => x.id));
  return {
    v: 1,
    kind: "exchanges",
    request: {
      table: "exchanges",
      ...window(r),
      sort: among(EXCHANGE_SORTS, r.sort),
      order: among(TABLE_ORDERS, r.order),
      only: only(EXCHANGES, r.only),
    },
    closing: close(t.closing),
    changeFrom: close(t.changeFrom),
    unfinished: flag(t.unfinished),
    rows,
    total: orNull(t.total, (v) => ({
      heldZat: orNull(obj(v).heldZat, count),
      heldCovers: count(obj(v).heldCovers),
      changeZat: orNull(obj(v).changeZat, whole),
      changeCovers: count(obj(v).changeCovers),
    })),
  };
}

function pools(t: Json): PoolTable {
  const r = obj(t.request);
  must(r.table === "mining-pools");
  const figures = (x: Json) => ({
    blocks: count(x.blocks),
    pct: pct(x.pct),
    rewardZat: orNull(x.rewardZat, count),
  });
  const rows = list(t.rows).map((row) => {
    const x = obj(row);
    return { id: among(MINING_POOL_IDS, x.id), ...figures(x) };
  });
  distinct(rows.map((x) => x.id));
  const rest = orNull(t.rest, (v) =>
    list(v).map((row) => {
      const x = obj(row);
      return { kind: among(POOL_REST_KINDS, x.kind), ...figures(x) };
    }),
  );
  distinct((rest ?? []).map((x) => x.kind));
  must(rows.length + (rest?.length ?? 0) > 0);
  const blocks = count(t.blocks);
  const listed = [...rows, ...(rest ?? [])].reduce((sum, x) => sum + x.blocks, 0);
  // Every block is in one row when every row is shown, and never in two.
  must(rest === null ? listed <= blocks : listed === blocks);
  const days = obj(t.days);
  return {
    v: 1,
    kind: "mining-pools",
    request: {
      table: "mining-pools",
      ...window(r),
      range: among(TABLE_RANGES, r.range),
      sort: among(POOL_SORTS, r.sort),
      order: among(TABLE_ORDERS, r.order),
      only: only(MINING_POOL_IDS, r.only),
    },
    fromDay: day(t.fromDay),
    toDay: day(t.toDay),
    unfinished: flag(t.unfinished),
    blocks,
    days: { computed: count(days.computed), expected: count(days.expected) },
    rows,
    rest,
  };
}

function largest(t: Json): LargestTable {
  const r = obj(t.request);
  must(r.table === "largest-transactions");
  const notes = list(t.coverage);
  must(notes.length <= MAX_NOTES);
  const rows = list(t.rows).map((row) => {
    const x = obj(row);
    must(typeof x.txid === "string" && /^[0-9a-f]{64}$/.test(x.txid));
    return {
      txid: x.txid as string,
      zat: count(x.zat),
      txKind: among(LARGEST_TX_KINDS, x.txKind),
      height: count(x.height),
      timestamp: seconds(x.timestamp),
    };
  });
  must(rows.length > 0);
  distinct(rows.map((x) => x.txid));
  return {
    v: 1,
    kind: "largest-transactions",
    request: {
      table: "largest-transactions",
      ...window(r),
      by: among(LARGEST_MEASURES, r.by),
      rows: count(r.rows),
    },
    coverage: notes.map((note) => {
      must(typeof note === "string" && note.length <= MAX_NOTE_LENGTH);
      return note as string;
    }),
    rows,
    tiedAtEnd: flag(t.tiedAtEnd),
    counted: count(t.counted),
    unmeasured: count(t.unmeasured),
  };
}
