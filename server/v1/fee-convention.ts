import { Hono } from "hono";
import type { Pool } from "pg";
import {
  FEE_CONVENTION_BUCKETS,
  FEE_CONVENTION_ERA_NOTES,
  PUBLISH_EXCESS_TOTALS,
  ZEBRA_RELAY_FLOOR_PER_ACTION_ZAT,
  ZIP2009_MARGINAL_FEE_ZAT,
  ZIP317_MARGINAL_FEE_ZAT,
  type FeeConventionBucket,
} from "@/domain";
import { DAY_SECONDS, utcDayFromSeconds } from "@/domain/time";
import { MAINNET_SITE_URL as SITE } from "@/lib/network";
import { Cached } from "../cached";
import {
  FEE_CONVENTION_DEFINITION,
  dayComplete,
  loadFeeConvention,
  type FeeConventionCellRow,
  type FeeConventionTables,
} from "../fee-convention";
import { chainDayExtent } from "../pool-usage";
import { parseSeriesWindow, type SeriesWindow } from "./analytics-series";
import { amount } from "./format";
import { routeGroupErrors, setCache } from "./http";
import { share } from "./map";
import { ParamError, rejectUnknown } from "./params";
import { createBuiltCache } from "./keyed-cache";
import { SHAPE_PARAMS, applyShape, parseShape } from "./series-shape";

/**
 * `/v1/analytics/fee-convention`: where each confirmed non-coinbase transaction's fee sits against
 * 5,000 zat × max(2, logical actions), ZIP 317's conventional fee before block 3,590,000, per day or month and privacy
 * kind, mixed transactions split by direction. From the tables `FeeConventionTracker` keeps; the
 * whole table set is memoised and cut in memory, so it rides `/v1`'s ordinary limits.
 *
 * Shares are over MEASURED transactions; `unmeasured` sits beside them, never folded in. A period
 * with nothing measured states no share (a gap, never a zero).
 */

export const V1_FEE_CONVENTION_PATH = "/v1/analytics/fee-convention";

const KIND_PARAM = {
  transparent: "transparent",
  mixed: "mixed",
  "fully-shielded": "shielded",
} as const;
type KindParam = keyof typeof KIND_PARAM;
const WIRE_KIND = {
  transparent: "transparent",
  mixed: "mixed",
  shielded: "fullyShielded",
} as const;
const DIRECTIONS = ["shielding", "unshielding", "indeterminate", "unrecorded"] as const;

const BUCKET_WIRE: Record<FeeConventionBucket, string> = {
  zero: "zero",
  "below-400": "below400",
  "below-1000": "below1000",
  "at-1000": "at1000",
  "below-5000": "below5000",
  "at-5000": "at5000",
  "above-5000": "above5000",
};
const BELOW: readonly FeeConventionBucket[] = [
  "zero",
  "below-400",
  "below-1000",
  "at-1000",
  "below-5000",
];

export const FEE_CONVENTION_BASIS =
  "The fee each confirmed non-coinbase transaction paid, against 5,000 zat × max(2, logical actions) at every height. That was ZIP 317's conventional fee before block 3,590,000; it is 1,000 per action since. Logical actions come from the indexed transaction, or from the node's bytes for the transactions the index cannot split. ZIP 317 is a wallet convention, not consensus: below it is not invalid. Shares are over measured transactions; buckets partition them.";

export function parseKind(raw: string | undefined): KindParam | null {
  if (raw === undefined || raw === "") return null;
  if (raw in KIND_PARAM) return raw as KindParam;
  throw new ParamError(
    "invalid_parameter",
    `kind must be one of ${Object.keys(KIND_PARAM).join(", ")}`,
  );
}

interface Sums {
  txs: number;
  buckets: Record<FeeConventionBucket | "unmeasured", number>;
  actions: number;
  feeZat: number;
  conventionZat: number;
  aboveZat: number;
  belowZat: number;
}

function emptySums(): Sums {
  return {
    txs: 0,
    buckets: Object.fromEntries(
      [...FEE_CONVENTION_BUCKETS, "unmeasured"].map((b) => [b, 0]),
    ) as Sums["buckets"],
    actions: 0,
    feeZat: 0,
    conventionZat: 0,
    aboveZat: 0,
    belowZat: 0,
  };
}

function addCell(s: Sums, c: FeeConventionCellRow): void {
  s.txs += c.txs;
  s.buckets[c.bucket] += c.txs;
  if (c.bucket === "unmeasured") return;
  s.actions += c.logicalActions;
  s.feeZat += c.feeZat;
  s.conventionZat += c.conventionZat;
  if (c.bucket === "above-5000") s.aboveZat += c.feeZat - c.conventionZat;
  else if (BELOW.includes(c.bucket)) s.belowZat += c.conventionZat - c.feeZat;
}

interface Extreme {
  zat: number;
  txid: string;
  count: number;
}

function segmentWire(
  s: Sums,
  path: string,
  unknowns: Record<string, string>,
  extreme: Extreme | null,
) {
  const measured = s.txs - s.buckets.unmeasured;
  const sh = (numerator: number, field: string) => {
    const v = share(numerator, measured);
    if (v === null) unknowns[`${path}.${field}`] = s.txs === 0 ? "nonexistent" : "unmeasured";
    return v;
  };
  const sum = (bs: readonly FeeConventionBucket[]) => bs.reduce((n, b) => n + s.buckets[b], 0);
  return {
    txs: s.txs,
    measured,
    unmeasured: s.buckets.unmeasured,
    buckets: Object.fromEntries(
      FEE_CONVENTION_BUCKETS.map((b) => [BUCKET_WIRE[b], s.buckets[b]]),
    ) as Record<string, number>,
    logicalActions: s.actions,
    atConvention: sh(s.buckets["at-5000"], "atConvention"),
    belowConvention: sh(sum(BELOW), "belowConvention"),
    aboveConvention: sh(s.buckets["above-5000"], "aboveConvention"),
    belowRelayFloor: sh(sum(["zero", "below-400"]), "belowRelayFloor"),
    atZip2009: sh(s.buckets["at-1000"], "atZip2009"),
    ...(PUBLISH_EXCESS_TOTALS
      ? {
          fee: amount(s.feeZat),
          convention: amount(s.conventionZat),
          paidAboveConvention: amount(s.aboveZat),
          paidBelowConvention: amount(s.belowZat),
          largestAboveConvention:
            extreme === null
              ? null
              : {
                  ...amount(extreme.zat),
                  txid: extreme.count === 1 ? extreme.txid : null,
                  ties: extreme.count,
                },
        }
      : {}),
  };
}

type Kind = FeeConventionCellRow["kind"];

/** Sums for one period: per kind, and per direction within mixed. */
function periodSums(cells: readonly FeeConventionCellRow[]) {
  const byKind: Record<Kind, Sums> = {
    transparent: emptySums(),
    mixed: emptySums(),
    shielded: emptySums(),
  };
  const byDirection = Object.fromEntries(DIRECTIONS.map((d) => [d, emptySums()])) as Record<
    (typeof DIRECTIONS)[number],
    Sums
  >;
  for (const c of cells) {
    addCell(byKind[c.kind], c);
    if (c.kind === "mixed") {
      const d = (DIRECTIONS as readonly string[]).includes(c.direction)
        ? (c.direction as (typeof DIRECTIONS)[number])
        : "unrecorded";
      addCell(byDirection[d], c);
    }
  }
  return { byKind, byDirection };
}

function monthOf(ts: number): number {
  const d = new Date(ts * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
}

/** The payload for a window, pure. */
export function buildFeeConvention(
  tables: FeeConventionTables,
  w: SeriesWindow,
  kind: KindParam | null,
  nowSec: number,
  chainFirstDay: number | null,
) {
  const inWindow = (ts: number) => ts >= w.fromTs && ts < w.toTs;
  const kinds: Kind[] = kind === null ? ["transparent", "mixed", "shielded"] : [KIND_PARAM[kind]];
  const periodOf = (day: number) => (w.interval === "month" ? monthOf(day) : day);

  // A past day last computed before it ended is counted "not computed" below, so none of its
  // partial cells enter a point or a total.
  const today = Math.floor(nowSec / DAY_SECONDS) * DAY_SECONDS;
  const stale = new Set(
    tables.states.filter((s) => s.day < today && !dayComplete(s)).map((s) => s.day),
  );
  const cellsByPeriod = new Map<number, FeeConventionCellRow[]>();
  for (const c of tables.cells) {
    if (!inWindow(c.day) || stale.has(c.day)) continue;
    const p = periodOf(c.day);
    const list = cellsByPeriod.get(p);
    if (list) list.push(c);
    else cellsByPeriod.set(p, [c]);
  }
  const extremeOf = (days: Set<number>, k: Kind): Extreme | null => {
    // Nothing is published from it while the totals are withheld, and it reads every row per point.
    if (!PUBLISH_EXCESS_TOTALS) return null;
    let best: Extreme | null = null;
    for (const e of tables.extremes) {
      if (!days.has(e.day) || e.kind !== k) continue;
      if (best !== null && e.maxExcessZat === best.zat) best.count += e.count;
      else if (best === null || e.maxExcessZat > best.zat) {
        best = { zat: e.maxExcessZat, txid: e.txid, count: e.count };
      }
    }
    return best;
  };

  const unknowns: Record<string, string> = {};
  const describe = (cells: readonly FeeConventionCellRow[], path: string) => {
    const { byKind, byDirection } = periodSums(cells);
    const days = new Set(cells.map((c) => c.day));
    const out: Record<string, unknown> = {};
    for (const k of kinds) {
      const seg = segmentWire(byKind[k], `${path}.${WIRE_KIND[k]}`, unknowns, extremeOf(days, k));
      out[WIRE_KIND[k]] =
        k === "mixed"
          ? {
              ...seg,
              byDirection: Object.fromEntries(
                DIRECTIONS.map((d) => [
                  d,
                  segmentWire(byDirection[d], `${path}.mixed.byDirection.${d}`, unknowns, null),
                ]),
              ),
            }
          : seg;
    }
    return out;
  };

  const points = [...cellsByPeriod.entries()]
    .sort(([a], [b]) => a - b)
    .map(([start, cells], i) => ({
      periodStart: utcDayFromSeconds(start),
      byKind: describe(cells, `data.points.${i}.byKind`),
    }));
  const totals = describe([...cellsByPeriod.values()].flat(), "data.totals.byKind");

  // Coverage: days in the window not computed, under an older definition, awaiting node bytes, or
  // holding transactions we could not measure.
  const notes: string[] = [];
  const todayStart = Math.floor(nowSec / DAY_SECONDS) * DAY_SECONDS;
  if (w.toTs > todayStart) {
    notes.push("The window includes today's unfinished UTC day; its figures cover the day so far.");
  }
  const states = new Map(tables.states.map((s) => [s.day, s]));
  const firstDay = chainFirstDay ?? tables.states[0]?.day ?? null;
  if (firstDay === null) {
    notes.push("Nothing is computed yet.");
  } else {
    let missing = 0;
    let pending = 0;
    let poisoned = 0;
    let noFee = 0;
    const lo = Math.max(w.fromTs, firstDay);
    const hi = Math.min(w.toTs, todayStart + DAY_SECONDS);
    for (let d = lo; d < hi; d += DAY_SECONDS) {
      const s = states.get(d);
      // A past day last computed before it ended holds part of the day: not computed yet.
      const stale = s !== undefined && d < todayStart && !dayComplete(s);
      if (s === undefined || s.definitionVersion !== FEE_CONVENTION_DEFINITION || stale) {
        missing += 1;
      } else {
        if (s.noFee > 0) noFee += 1;
        if (s.pendingBytes > 0) pending += 1;
        if (s.inconsistent > 0 || s.unmodelled > 0 || s.crossCheckMismatches > 0) poisoned += 1;
      }
    }
    if (missing > 0) notes.push(`${missing} day(s) in this window are not computed yet.`);
    if (pending > 0) {
      notes.push(
        `${pending} day(s) hold transactions awaiting the node's bytes; they are counted as unmeasured until read.`,
      );
    }
    if (noFee > 0) {
      notes.push(
        `${noFee} day(s) hold transactions whose fee could not be derived; they are counted as unmeasured.`,
      );
    }
    if (poisoned > 0) {
      notes.push(
        `${poisoned} day(s) hold transactions whose actions could not be checked; those, and every transaction of the same version that day, are counted as unmeasured.`,
      );
    }
  }

  return {
    coverage: { status: notes.length === 0 ? ("complete" as const) : ("partial" as const), notes },
    data: { interval: w.interval, totals: { byKind: totals }, points },
    unknowns,
  };
}

export const FEE_CONVENTION_THRESHOLDS = {
  convention: {
    perActionZat: ZIP317_MARGINAL_FEE_ZAT,
    status: "ZIP 317 Revisions 0–1, before block 3,590,000",
  },
  zip2009: {
    perActionZat: ZIP2009_MARGINAL_FEE_ZAT,
    status: "ZIP 317 Revision 2 (ZIP 2009), in force from block 3,590,000",
  },
  relayFloor: {
    perActionZat: ZEBRA_RELAY_FLOOR_PER_ACTION_ZAT,
    status: "Zebra 7.2 node relay policy, minimum 800 per transaction",
  },
} as const;

// ------------------------------------------------------------------------------- route

const MEMO_MS = 10 * 60 * 1000;
const STALE_MS = 30 * 60 * 1000;

interface Loaded {
  tables: FeeConventionTables;
  chainFirstDay: number | null;
}

export interface V1FeeConventionDeps {
  pool: Pool;
  now?: () => number;
  /** Injectable so the HTTP contract is testable without a database. */
  load?: () => Promise<Loaded>;
}

export function v1FeeConventionRoutes(deps: V1FeeConventionDeps): Hono {
  const app = new Hono();
  const now = deps.now ?? Date.now;
  const nowSec = () => Math.floor(now() / 1000);
  const load =
    deps.load ??
    (async (): Promise<Loaded> => {
      const [tables, extent] = await Promise.all([
        loadFeeConvention(deps.pool),
        chainDayExtent(deps.pool, nowSec()),
      ]);
      return { tables, chainFirstDay: extent?.first ?? null };
    });
  const memo = new Cached<Loaded>(MEMO_MS, { staleMs: STALE_MS });
  const answers = createBuiltCache(now);

  app.onError(routeGroupErrors("the chain index could not answer just now; retry shortly"));

  app.get(V1_FEE_CONVENTION_PATH, async (c) => {
    const q = c.req.query();
    rejectUnknown(q, ["from", "to", "interval", "kind", ...SHAPE_PARAMS]);
    const shape = parseShape(q);
    const w = parseSeriesWindow(q);
    const kind = parseKind(q.kind);
    const loaded = await memo.get(load);
    const built = await answers(`${w.from}|${w.to}|${w.interval}|${kind ?? ""}`, () =>
      buildFeeConvention(loaded.tables, w, kind, nowSec(), loaded.chainFirstDay),
    );
    setCache(c, "series");
    return c.json(
      applyShape(
        {
          query: { from: w.from, to: w.to, interval: w.interval, kind },
          coverage: built.coverage,
          source: { name: "ShieldedScan", url: `${SITE}/charts/fee-convention` },
          basis: FEE_CONVENTION_BASIS,
          caveats: FEE_CONVENTION_ERA_NOTES,
          thresholds: FEE_CONVENTION_THRESHOLDS,
          data: built.data,
          unknowns: built.unknowns,
          asOf: nowSec(),
        },
        shape,
      ),
    );
  });

  return app;
}
