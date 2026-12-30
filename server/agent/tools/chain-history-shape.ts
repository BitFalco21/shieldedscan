import { formatCount, formatSharePct, formatZec } from "@/lib/format";
import { labelFor } from "./enrich";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === "number" ? v : NaN);
const zatOf = (v: unknown): unknown => (isObj(v) ? v.zat : null);

/**
 * The payload without what the note beside it already says, its `data` replaced. A series goes in
 * `points`, at the top level: the cap on a long one trims only arrays that stand there.
 */
function withData(payload: Obj, data: Obj, points?: readonly unknown[]): Obj {
  const { basis: _basis, source: _source, unknowns: _unknowns, ...rest } = payload;
  return { ...rest, data, ...(points === undefined ? {} : { points }) };
}

/** Marks a point that is counted only in part, and nothing on one that is whole. */
const partial = (p: Obj): Obj => (p.complete === false ? { partial: true } : {});

function flatBlocks(v: unknown, whole: boolean): Obj {
  if (!isObj(v)) return {};
  const [tx, fees, gaps] = [v.transactions, v.fees, v.intervals].map((x) => (isObj(x) ? x : {}));
  return {
    ...(v.periodStart === undefined ? {} : { periodStart: v.periodStart, ...partial(v) }),
    blocks: v.blocks,
    ...(whole ? { heights: v.heights } : {}),
    transactions: tx!.total,
    transparent: tx!.transparent,
    mixed: tx!.mixed,
    fullyShielded: tx!.fullyShielded,
    ...(whole ? { coinbase: tx!.coinbase } : {}),
    feesZat: zatOf(fees!.value),
    feeBlocks: fees!.blocks,
    averageSeconds: gaps!.averageSeconds,
    longest: gaps!.longest,
    over10Minutes: gaps!.over10Minutes,
    ...(whole ? { over30Minutes: gaps!.over30Minutes, over60Minutes: gaps!.over60Minutes } : {}),
  };
}

/**
 * The first period with the most (or fewest) transactions, and how many share the figure. Only
 * among whole periods: an hour five minutes old is not a quiet one.
 */
function extreme(all: readonly Obj[], sign: 1 | -1): Obj | null {
  const points = all.filter((p) => p.partial !== true);
  if (points.length < 2) return null;
  const best = Math.max(...points.map((p) => sign * num(p.transactions)));
  const at = points.filter((p) => sign * num(p.transactions) === best);
  return at[0] === undefined
    ? null
    : { periodStart: at[0].periodStart, transactions: at[0].transactions, tied: at.length };
}

/** `/v1/analytics/blocks` as the model reads it: short rows, with the busiest and quietest named. */
export function compactBlocks(payload: unknown, grouped: boolean): unknown {
  if (!isObj(payload) || !isObj(payload.data) || !Array.isArray(payload.data.points)) {
    return payload;
  }
  const totals = flatBlocks(payload.data.totals, true);
  if (!grouped) return withData(payload, { totals });
  const points = payload.data.points.map((p) => flatBlocks(p, false));
  return withData(
    payload,
    {
      interval: payload.data.interval,
      totals,
      extremes: { mostTransactions: extreme(points, 1), fewestTransactions: extreme(points, -1) },
    },
    points,
  );
}

/** `/v1/analytics/largest`, the counts as one line per amount. */
export function compactLargest(payload: unknown): unknown {
  if (!isObj(payload) || !isObj(payload.data) || !isObj(payload.data.counts)) return payload;
  const { counts, transactions, ...rest } = payload.data;
  const edges = Array.isArray(counts.atLeast) ? counts.atLeast.filter(isObj) : [];
  return withData(payload, {
    ...rest,
    transactions: (Array.isArray(transactions) ? transactions.filter(isObj) : []).map(
      ({ value, ...t }) => ({ ...t, valueZat: zatOf(value) }),
    ),
    counted: counts.transactions,
    atLeast: edges.map((e) => {
      const zec = Number(zatOf(e.value)) / 1e8;
      return `${zec.toLocaleString("en-US", { maximumFractionDigits: 2 })} ZEC or more: ${formatCount(num(e.transactions))}`;
    }),
    unmeasured: counts.unmeasured,
  });
}

/** `/tx-versions` or `/output-types`: each row with its share of the period, ready to quote. */
export function compactKinds(
  payload: unknown,
  list: "versions" | "types",
  total: "transactions" | "outputs",
  grouped: boolean,
): unknown {
  if (!isObj(payload) || !isObj(payload.data) || !Array.isArray(payload.data.points)) {
    return payload;
  }
  const shaped = (v: unknown): unknown => {
    if (!isObj(v) || !Array.isArray(v[list])) return v;
    const all = num(v[total]);
    return {
      ...v,
      [list]: v[list].filter(isObj).map(({ byKind, outputsByKind, ...row }) => ({
        ...row,
        ...(all > 0
          ? {
              share: `${formatSharePct((num(row[total]) / all) * 100)} of ${formatCount(all)}`,
            }
          : {}),
        byKind: byKind ?? outputsByKind,
      })),
    };
  };
  // One line per row in a series: ninety periods of every type would be tens of thousands of tokens.
  const line = (v: unknown): unknown => {
    if (!isObj(v) || !Array.isArray(v[list])) return v;
    const all = num(v[total]);
    return {
      periodStart: v.periodStart,
      ...partial(v),
      [total]: v[total],
      [list]: v[list].filter(isObj).map((row) => {
        const n = num(row[total]);
        return `${String(row.version ?? row.type)}: ${formatCount(n)} (${formatSharePct((n / all) * 100)})`;
      }),
    };
  };
  const { points, totals, interval } = payload.data;
  return grouped
    ? withData(payload, { interval, totals: shaped(totals) }, points.map(line))
    : withData(payload, { totals: shaped(totals) });
}

/** `/v1/rich-list/months`: every month as finished figures, and the first against the last. */
export function compactHolders(payload: unknown): unknown {
  if (!isObj(payload) || !isObj(payload.data) || !Array.isArray(payload.data.points)) {
    return payload;
  }
  const points = payload.data.points.filter(isObj);
  const line = (p: Record<string, unknown>) => ({
    month: p.month,
    height: p.height,
    addresses: formatCount(num(p.addresses)),
    held: zec(p.held),
    atLeast: rows(p.atLeast).map(
      (r) => `${formatCount(num(r.zec))} ZEC: ${formatCount(num(r.addresses))}`,
    ),
    top: rows(p.top).map(topLine),
  });
  const first = points[0];
  const last = points.at(-1);
  // Long windows keep each year's last month: a hundred full rows are more than an answer uses.
  const kept =
    points.length <= MAX_MONTH_ROWS
      ? points
      : points.filter((p) => String(p.month).endsWith("-12") || p === first || p === last);
  const data = {
    ...(kept.length < points.length
      ? {
          shown: "the first and last months and each December; ask for a shorter window for others",
        }
      : {}),
    ...(first !== undefined && last !== undefined && first !== last
      ? {
          change: {
            from: first.month,
            to: last.month,
            addresses: signed(num(last.addresses) - num(first.addresses)),
          },
        }
      : {}),
  };
  return withData(payload, data, kept.map(line));
}

/** `/v1/rich-list/months/{month}`: the list with the site's own names beside the addresses. */
export function compactTopHolders(payload: unknown): unknown {
  if (!isObj(payload) || !isObj(payload.data)) return payload;
  const d = payload.data;
  return withData(payload, {
    month: d.month,
    height: d.height,
    addresses: formatCount(num(d.addresses)),
    held: zec(d.held),
    top: rows(d.top).map(topLine),
    items: rows(d.items).map((r) => ({
      rank: r.rank,
      address: r.address,
      ...labelFor(r.address),
      balanceZat: zatOf(r.balance),
    })),
  });
}

const MAX_MONTH_ROWS = 24;
const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);
const zec = (v: unknown) => formatZec(num(zatOf(v)));
const signed = (n: number) => `${n > 0 ? "+" : ""}${n < 0 ? "-" : ""}${formatCount(Math.abs(n))}`;
const topLine = (t: Record<string, unknown>) => {
  const s = isObj(t.share) ? t.share : {};
  return `top ${formatCount(num(t.count))}: ${zec(t.held)}, ${String(s.pct)}% of held`;
};
