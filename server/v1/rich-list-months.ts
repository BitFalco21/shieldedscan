import { Hono } from "hono";
import type { Pool } from "pg";
import { utcDayFromSeconds } from "@/domain/time";
import { MAINNET_SITE_URL as SITE } from "@/lib/network";
import {
  MONTH_TOP,
  lastFinishedMonth,
  loadMonthEnds,
  loadMonthTop,
  type MonthEnd,
  type MonthHolder,
} from "../past-balances";
import { amount } from "./format";
import { routeGroupErrors, setCache } from "./http";
import { ParamError, parseOptionalDayEdges, rejectUnknown } from "./params";

/**
 * `/v1/rich-list/months` and `/v1/rich-list/months/{month}`: how many transparent addresses held
 * ZEC at the end of each month, how it was spread, and who the largest were. A finished month
 * never changes, so only the newest is ever waited for.
 */

export const V1_RICH_LIST_MONTHS_PATH = "/v1/rich-list/months";
export const V1_RICH_LIST_MONTH_PATH = "/v1/rich-list/months/{month}";
export const V1_RICH_LIST_MONTHS_PATHS = [V1_RICH_LIST_MONTHS_PATH, V1_RICH_LIST_MONTH_PATH];

export const RICH_LIST_MONTHS_BASIS =
  "every transparent address with a positive balance at the highest block of each UTC month. `held` is what they held together, the denominator of every share; `unattributed` is transparent value no single address holds and is in neither. Shielded balances are in none of it, and an address is not an owner.";

const FIRST_MONTH = "2016-10-01";
const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

export interface V1RichListMonthsDeps {
  pool: Pool;
  now?: () => number;
  /** The reads, injectable so the contract is testable without a database. */
  monthEnds?: typeof loadMonthEnds;
  monthTop?: typeof loadMonthTop;
}

const nextMonth = (month: string): string =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1))
    .toISOString()
    .slice(0, 10);

const heldBy = (m: MonthEnd): number => m.bands.reduce((sum, b) => sum + b.totalZat, 0);

const share = (part: number, whole: number) => ({
  pct: whole === 0 ? null : Math.round((part / whole) * 10_000) / 100,
  numerator: part,
  denominator: whole,
});

/** One month's end. `atLeast` counts holders of that many ZEC or more, each including the next. */
export function monthTotals(m: MonthEnd) {
  const held = heldBy(m);
  return {
    month: m.month.slice(0, 7),
    height: m.height,
    addresses: m.bands.reduce((sum, b) => sum + b.addresses, 0),
    held: amount(held),
    unattributed: amount(m.unattributedZat),
    atLeast: m.bands.slice(1).map((b, i) => ({
      zec: b.fromZat / 100_000_000,
      addresses: m.bands.slice(i + 1).reduce((sum, x) => sum + x.addresses, 0),
    })),
    top: m.topZat.map((t) => ({
      count: t.count,
      held: amount(t.totalZat),
      share: share(t.totalZat, held),
    })),
  };
}

export function monthDetail(m: MonthEnd, holders: readonly MonthHolder[]) {
  const held = heldBy(m);
  return {
    ...monthTotals(m),
    bands: m.bands.map((b) => ({
      from: amount(b.fromZat),
      addresses: b.addresses,
      held: amount(b.totalZat),
      share: share(b.totalZat, held),
    })),
    items: holders.map((h) => ({
      rank: h.rank,
      address: h.address,
      balance: amount(h.balanceZat),
    })),
  };
}

/** The finished months of `[from, to)` that are not stored, oldest first. */
export function missingMonths(from: string, to: string, stored: readonly MonthEnd[]): string[] {
  const have = new Set(stored.map((m) => m.month));
  const missing: string[] = [];
  for (let m = from; m < to; m = nextMonth(m)) if (!have.has(m)) missing.push(m.slice(0, 7));
  return missing;
}

function intParam(raw: string | undefined, name: string, min: number, max: number, or: number) {
  if (raw === undefined || raw === "") return or;
  const n = /^\d{1,6}$/.test(raw) ? Number(raw) : NaN;
  if (!(n >= min && n <= max)) {
    throw new ParamError("invalid_parameter", `${name} must be a whole number, ${min} to ${max}`);
  }
  return n;
}

export function v1RichListMonthsRoutes(deps: V1RichListMonthsDeps): Hono {
  const app = new Hono();
  const nowSec = () => Math.floor((deps.now ?? Date.now)() / 1000);
  const monthEnds = deps.monthEnds ?? loadMonthEnds;
  const monthTop = deps.monthTop ?? loadMonthTop;
  const source = { name: "ShieldedScan", url: `${SITE}/rich-list` };
  /** The month after the newest finished one. */
  const openMonth = () => nextMonth(lastFinishedMonth(nowSec()));

  app.onError(routeGroupErrors("the past rich lists could not be read just now; retry shortly"));

  app.get("/v1/rich-list/months", async (c) => {
    const q = c.req.query();
    rejectUnknown(q, ["from", "to"]);
    const { fromTs, toTs } = parseOptionalDayEdges(q);
    const monthOf = (ts: number) => `${utcDayFromSeconds(ts).slice(0, 7)}-01`;
    const asked = fromTs === null ? FIRST_MONTH : monthOf(fromTs);
    const from = asked < FIRST_MONTH ? FIRST_MONTH : asked;
    // Every month the window touches: `to` is exclusive, so its first day adds nothing.
    const until = toTs === null ? openMonth() : nextMonth(monthOf(toTs - 1));
    const to = until > openMonth() ? openMonth() : until;
    const months = await monthEnds(deps.pool, from, to);
    const missing = missingMonths(from, to, months);
    const notes: string[] = [];
    if (missing.length > 0) notes.push(`Not held: ${missing.join(", ")}.`);
    if (until > to || toTs === null) {
      notes.push("The current month is not over; `/v1/rich-list/distribution` is the list now.");
    }
    setCache(c, missing.length > 0 ? "openWindow" : "aggregate");
    return c.json({
      query: { from: q.from ?? null, to: q.to ?? null },
      coverage: {
        status: missing.length > 0 || until > to || from >= openMonth() ? "partial" : "complete",
        notes,
      },
      source,
      basis: RICH_LIST_MONTHS_BASIS,
      data: { points: months.map(monthTotals) },
      unknowns: {},
      asOf: nowSec(),
    });
  });

  app.get("/v1/rich-list/months/:month", async (c) => {
    const q = c.req.query();
    rejectUnknown(q, ["limit", "after"]);
    const raw = c.req.param("month");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) {
      throw new ParamError("invalid_parameter", "month must be a UTC month: YYYY-MM");
    }
    const month = `${raw}-01`;
    if (month < FIRST_MONTH || month >= openMonth()) {
      throw new ParamError(
        "invalid_parameter",
        "month must be a finished month since 2016-10; the list now is at /v1/rich-list",
      );
    }
    const limit = intParam(q.limit, "limit", 1, MAX_LIMIT, DEFAULT_LIMIT);
    const after = intParam(q.after, "after", 0, MONTH_TOP - 1, 0);
    const [m] = await monthEnds(deps.pool, month, nextMonth(month));
    const holders = m ? await monthTop(deps.pool, month, after, limit) : [];
    setCache(c, m ? "settledWindow" : "openWindow");
    return c.json({
      query: { month: raw, limit, after },
      coverage: m
        ? { status: "complete", notes: [] }
        : { status: "partial", notes: ["This month's end is not held."] },
      source,
      basis: RICH_LIST_MONTHS_BASIS,
      data: m ? monthDetail(m, holders) : null,
      unknowns: m ? {} : { data: "unmeasured" },
      asOf: nowSec(),
    });
  });

  return app;
}
