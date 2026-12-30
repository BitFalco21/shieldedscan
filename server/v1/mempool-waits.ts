import { Hono } from "hono";
import type { Pool } from "pg";
import {
  MEMPOOL_FEE_TIERS,
  MEMPOOL_WAIT_KINDS,
  MEMPOOL_WAIT_MIN_SAMPLE,
  MEMPOOL_WAIT_THRESHOLDS,
  type MempoolArrivals,
  type MempoolFeeTier,
  type MempoolWaitGroup,
  type MempoolWaitKind,
  type MempoolWaits,
} from "@/domain";
import { DAY_SECONDS, utcDayFromSeconds } from "@/domain/time";
import { MAINNET_SITE_URL as SITE } from "@/lib/network";
import { Cached } from "../cached";
import {
  defaultMempoolWindow,
  loadMempoolWaitFrame,
  loadMempoolWaits,
  type MempoolWaitFrame,
  type MempoolWaitWindow,
} from "../mempool-waits-read";
import { parseSeriesWindow } from "./analytics-series";
import { routeGroupErrors, setCache } from "./http";
import { createKeyedCache } from "./keyed-cache";
import { share } from "./map";
import { rejectUnknown } from "./params";
import {
  createWindowAdmission,
  windowBusyResponse,
  type WindowAdmission,
} from "./windowed/admission";

/**
 * `/v1/mempool/waits`: how long transactions waited in our node's mempool before being mined, over
 * a window of UTC days, by fee tier and privacy kind, from the day counts `MempoolWaitTracker`
 * keeps. With no window, the last seven complete days.
 *
 * Every distinct window is a query, so it runs behind the windowed analytics' admission gate and
 * Caddy's `v1_analytics` zones, and an answer is cached by window.
 */

export const V1_MEMPOOL_WAITS_PATH = "/v1/mempool/waits";

const SETTLED_TTL_MS = 6 * 60 * 60 * 1000;
const OPEN_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX = 500;

const TIER_KEY: Record<MempoolFeeTier, string> = {
  "under-1000": "under1000",
  "1000-4999": "from1000To4999",
  "5000-plus": "from5000",
  unknown: "unknown",
};
const KIND_KEY: Record<MempoolWaitKind, string> = {
  transparent: "transparent",
  mixed: "mixed",
  shielded: "fullyShielded",
};

const BASIS =
  "One node's view. A wait starts when this explorer's node accepted the transaction and ends at its recorder's first poll (every 3 s) with the block as the tip; it is of transactions that were mined, and `arrivals` counts what became of all those first seen in the window, as of when each day was last computed: one mined long after leaving our mempool stays in `leftUnmined`. Days are UTC by when our index stored the block. Only covered blocks count: watched for the 15 s before them, seen as the tip and indexed within 15 s; the others are counted under `uncovered` by reason. In a covered block a non-coinbase transaction is `measured`, `unseen` (mined before we listed it, or never sent to our node, so the true waits are slightly shorter), `censored` (it arrived while we were not watching) or `inconsistent` (its times contradict the block's). A transaction that left and came back keeps its first arrival. Percentiles are nearest-rank whole seconds. `byFeeTier` is the fee in zatoshis per max(2, ZIP 317 logical actions); `unknown` has no fee or no action count, as every version 7 transaction does for now.";

type Unknowns = Record<string, string>;

function groupWire(
  g: MempoolWaitGroup,
  path: string,
  unknowns: Unknowns,
  /** Why nothing can be stated at all, when nothing in the window was measured. */
  nothing: boolean,
  recorded: boolean,
) {
  const why = nothing ? "unmeasured" : "indeterminate";
  const stated = <T>(value: T | null, field: string): T | null => {
    if (value === null) unknowns[`${path}.${field}`] = why;
    return value;
  };
  const enough = g.transactions >= MEMPOOL_WAIT_MIN_SAMPLE;
  if (!recorded) unknowns[`${path}.transactions`] = "unmeasured";
  return {
    transactions: recorded ? g.transactions : null,
    waitSeconds: {
      p10: stated(g.p10Seconds, "waitSeconds.p10"),
      median: stated(g.medianSeconds, "waitSeconds.median"),
      p90: stated(g.p90Seconds, "waitSeconds.p90"),
      p99: stated(g.p99Seconds, "waitSeconds.p99"),
    },
    minedInNextBlock: stated(
      enough ? share(g.nextBlock, g.transactions) : null,
      "minedInNextBlock",
    ),
    minedWithinTwoBlocks: stated(
      enough ? share(g.withinTwoBlocks, g.transactions) : null,
      "minedWithinTwoBlocks",
    ),
  };
}

function arrivalsWire(a: MempoolArrivals, path: string, unknowns: Unknowns, recorded: boolean) {
  if (!recorded) {
    unknowns[path] = "unmeasured";
    return null;
  }
  const unmined =
    a.seen >= MEMPOOL_WAIT_MIN_SAMPLE ? share(a.leftUnmined + a.stillHeld, a.seen) : null;
  if (unmined === null) unknowns[`${path}.unminedShare`] = "indeterminate";
  return {
    seen: a.seen,
    leftUnmined: a.leftUnmined,
    stillHeld: a.stillHeld,
    unminedShare: unmined,
  };
}

function coverageNotes(w: MempoolWaits, fromTs: number, toTs: number, todayStart: number) {
  const notes: string[] = [];
  if (w.recordingSince === null) notes.push("Nothing has been recorded yet.");
  else if (fromTs < w.recordingSince) {
    notes.push(
      `Recording began at ${new Date(w.recordingSince * 1000).toISOString().replace(".000", "")}; nothing earlier was measured.`,
    );
  }
  if (w.coverage === null) notes.push("No day in this window is recorded.");
  if (w.daysComputed < w.daysExpected) {
    notes.push(`${w.daysExpected - w.daysComputed} day(s) in this window are not computed yet.`);
  }
  const hasToday = toTs > todayStart;
  if (hasToday) {
    notes.push("The window includes today's unfinished UTC day; its figures cover the day so far.");
  }
  const open = w.daysComputed - w.daysFinal - (hasToday && w.daysComputed > 0 ? 1 : 0);
  if (open > 0) notes.push(`${open} day(s) just ended and may still change.`);
  const c = w.coverage;
  if (c !== null && c.blocksCovered < c.blocks) {
    const n = (x: number) => x.toLocaleString("en-US");
    notes.push(
      `${n(c.blocks - c.blocksCovered)} of ${n(c.blocks)} blocks are not covered; their ${n(c.transactions - c.transactionsCovered)} transactions are in no wait below.`,
    );
  }
  return notes;
}

/** The payload for a loaded window, pure. */
export function buildMempoolWaits(
  { waits, tail, points }: MempoolWaitWindow,
  ctx: {
    query: { from: string | null; to: string | null; interval: "day" | "month" };
    fromTs: number;
    toTs: number;
    nowSec: number;
  },
) {
  const unknowns: Unknowns = {};
  const todayStart = Math.floor(ctx.nowSec / DAY_SECONDS) * DAY_SECONDS;
  const notes = coverageNotes(waits, ctx.fromTs, ctx.toTs, todayStart);
  const c = waits.coverage;
  const recorded = c !== null;
  const nothing = waits.overall.transactions === 0;
  if (!recorded) {
    unknowns["coverage.blocks"] = "unmeasured";
    unknowns["coverage.transactions"] = "unmeasured";
  }
  if (waits.recordingSince === null) unknowns["data.recordingSince"] = "nonexistent";
  if (nothing) unknowns["data.totals.overall.waitedOver"] = "unmeasured";
  const keyed = <K extends string, T>(
    keys: readonly K[],
    name: Record<K, string>,
    of: (k: K) => T,
  ) => Object.fromEntries(keys.map((k) => [name[k], of(k)]));
  return {
    query: ctx.query,
    coverage: {
      status: notes.length === 0 ? ("complete" as const) : ("partial" as const),
      notes,
      days: { expected: waits.daysExpected, computed: waits.daysComputed, final: waits.daysFinal },
      blocks: c && { total: c.blocks, covered: c.blocksCovered, uncovered: c.uncoveredBlocks },
      transactions: c && {
        total: c.transactions,
        covered: c.transactionsCovered,
        uncovered: c.uncoveredTransactions,
        measured: c.measured,
        unseen: c.unseen,
        censored: c.censored,
        inconsistent: c.inconsistent,
      },
    },
    source: { name: "ShieldedScan", url: `${SITE}/mempool` },
    basis: BASIS,
    data: {
      recordingSince: waits.recordingSince,
      window: { from: waits.from, to: waits.to, toExclusive: true as const },
      interval: ctx.query.interval,
      totals: {
        overall: {
          ...groupWire(waits.overall, "data.totals.overall", unknowns, nothing, recorded),
          // Counts, so exact at any sample size: only an unmeasured window has none to give.
          waitedOver: nothing
            ? null
            : {
                ...Object.fromEntries(
                  MEMPOOL_WAIT_THRESHOLDS.map((s, i) => [`seconds${s}`, tail.over[i]!]),
                ),
                longestSeconds: tail.longestSeconds,
              },
          arrivals: arrivalsWire(
            waits.arrivals,
            "data.totals.overall.arrivals",
            unknowns,
            recorded,
          ),
        },
        byFeeTier: keyed(MEMPOOL_FEE_TIERS, TIER_KEY, (t) => {
          const path = `data.totals.byFeeTier.${TIER_KEY[t]}`;
          return {
            ...groupWire(waits.byFeeTier[t], path, unknowns, nothing, recorded),
            arrivals: arrivalsWire(
              waits.arrivalsByFeeTier[t],
              `${path}.arrivals`,
              unknowns,
              recorded,
            ),
          };
        }),
        byKind: keyed(MEMPOOL_WAIT_KINDS, KIND_KEY, (k) =>
          groupWire(
            waits.byKind[k],
            `data.totals.byKind.${KIND_KEY[k]}`,
            unknowns,
            nothing,
            recorded,
          ),
        ),
      },
      points: points.map((p, i) => ({
        periodStart: utcDayFromSeconds(p.periodStart),
        overall: groupWire(p.overall, `data.points.${i}.overall`, unknowns, false, true),
      })),
    },
    unknowns,
    asOf: ctx.nowSec,
  };
}

export interface V1MempoolWaitsDeps {
  pool: Pool;
  admission?: WindowAdmission;
  now?: () => number;
  /** Injectable so the HTTP contract is testable without a database. */
  frame?: () => Promise<MempoolWaitFrame>;
  load?: (
    w: { fromTs: number; toTs: number; interval: "day" | "month" },
    recordingSince: number | null,
  ) => Promise<MempoolWaitWindow>;
}

export function v1MempoolWaitsRoutes(deps: V1MempoolWaitsDeps): Hono {
  const app = new Hono();
  const now = deps.now ?? Date.now;
  const nowSec = () => Math.floor(now() / 1000);
  const admit = deps.admission ?? createWindowAdmission();
  const loadFrame = deps.frame ?? (() => loadMempoolWaitFrame(deps.pool));
  const load = deps.load ?? ((w, since) => loadMempoolWaits(deps.pool, w, since, nowSec()));
  // Where recording began and the newest final day move once a day.
  const frames = new Cached<MempoolWaitFrame>(60_000, { staleMs: 10 * 60_000 });
  const cached = createKeyedCache({ now, max: CACHE_MAX });
  const upstream = routeGroupErrors("the mempool record could not answer just now; retry shortly");

  app.onError((err, c) => windowBusyResponse(err, c, nowSec()) ?? upstream(err, c));

  app.get(V1_MEMPOOL_WAITS_PATH, async (c) => {
    const q = c.req.query();
    rejectUnknown(q, ["from", "to", "interval"]);
    const frame = await frames.get(loadFrame);
    const todayStart = Math.floor(nowSec() / DAY_SECONDS) * DAY_SECONDS;
    const asked = { ...q };
    if (!q.from && !q.to) {
      const w = defaultMempoolWindow(frame, nowSec());
      asked.from = utcDayFromSeconds(w.fromTs);
      asked.to = utcDayFromSeconds(w.toTs);
    }
    const parsed = parseSeriesWindow(asked);
    // An open edge is the recording's own: its first day, or the end of today.
    const toTs = Math.min(parsed.toTs, todayStart + DAY_SECONDS);
    const recordedFrom = Math.floor((frame.recordingSince ?? nowSec()) / DAY_SECONDS) * DAY_SECONDS;
    const fromTs =
      parsed.from === null ? Math.min(recordedFrom, toTs - DAY_SECONDS) : parsed.fromTs;
    const window = { fromTs, toTs: Math.max(toTs, fromTs), interval: parsed.interval };
    const isSettled = (w: MempoolWaitWindow) =>
      window.toTs <= todayStart - 2 * DAY_SECONDS && w.waits.daysFinal === w.waits.daysExpected;
    const loaded = await cached(
      `${window.fromTs}:${window.toTs}:${window.interval}`,
      (w: MempoolWaitWindow) => (isSettled(w) ? SETTLED_TTL_MS : OPEN_TTL_MS),
      () => admit(() => load(window, frame.recordingSince)),
    );
    setCache(c, isSettled(loaded) ? "settledWindow" : "openWindow");
    return c.json(
      buildMempoolWaits(loaded, {
        query: { from: q.from || null, to: q.to || null, interval: parsed.interval },
        ...window,
        nowSec: nowSec(),
      }),
    );
  });

  return app;
}
