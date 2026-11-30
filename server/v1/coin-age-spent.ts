import { Hono } from "hono";
import type { Pool } from "pg";
import { WOKEN_BANDS, wokenWindow, type WokenSeries, type WokenSums } from "@/domain/awakenings";
import { MAINNET_SITE_URL as SITE } from "@/lib/network";
import { loadWokenSeries } from "../awakenings";
import { Cached } from "../cached";
import { parseSeriesWindow, type SeriesWindow } from "./analytics-series";
import { COIN_AGE_STALE_BLOCKS, loadTipHeight } from "./coin-age";
import { amount } from "./format";
import { routeGroupErrors, setCache } from "./http";
import { createKeyedCache } from "./keyed-cache";
import { rejectUnknown } from "./params";

/**
 * `/v1/analytics/coin-age/spent`: transparent value spent at least a year after it was created,
 * per day or month, by how old it was; and how much has sat unspent for a year or more. Read from
 * the coin-age matrix, so the ages are the coin-age chart's own.
 */

export const V1_COIN_AGE_SPENT_PATH = "/v1/analytics/coin-age/spent";

export const COIN_AGE_SPENT_BASIS =
  "every transparent output this explorer indexes that a block spent at least a year after the block that created it, by the coin-age chart's calendar bands measured on the day it was spent (`1y2y` is created after the same date two years before and on or before the same date one year before). A block's day is the latest header day at or below its height. The whole output counts, even when most of it returns as change. An address is not a holder: one wallet moving its own coins, an exchange's included, spends them. `unspentOverOneYear` is read at the coin-age table's newest block, not at the window's end, and its share is of all unspent transparent ZEC, not of the supply.";

type Amount = ReturnType<typeof amount>;

/** A sum as an amount; past 2^53 zatoshi a JS number would round it, so that fails loudly. */
function safeAmount(zat: number): Amount {
  if (!Number.isSafeInteger(zat)) throw new Error("a coin-age sum passed 2^53 zatoshi");
  return amount(zat);
}

function sumsOut(s: WokenSums) {
  return {
    value: safeAmount(s.valueZat),
    outputs: s.outputs,
    bands: s.bands.map((b) => ({ key: b.key, value: safeAmount(b.valueZat), outputs: b.outputs })),
  };
}

const share = (numerator: number, denominator: number) => ({
  pct: denominator === 0 ? 0 : Math.round((numerator / denominator) * 10_000) / 100,
  numerator,
  denominator,
});

/** The window as the wire states it: `wokenWindow`'s arithmetic, amounts as zatoshi and decimal. */
export function buildCoinAgeSpent(series: WokenSeries, w: SeriesWindow, tipHeight: number | null) {
  const win = wokenWindow(series, w);
  const notes = [...win.notes];
  if (
    series.applied !== null &&
    tipHeight !== null &&
    tipHeight - series.applied.height > COIN_AGE_STALE_BLOCKS
  ) {
    notes.push(
      `The coin-age table stands at block ${series.applied.height}, ${tipHeight - series.applied.height} blocks below the chain's tip: it has fallen behind.`,
    );
  }
  const old = win.unspentOverOneYear;
  return {
    coverage: { status: notes.length === 0 ? ("complete" as const) : ("partial" as const), notes },
    data: {
      interval: win.interval,
      bands: WOKEN_BANDS.map((b) => ({ key: b.key, label: b.label })),
      counted: win.counted,
      totals: win.totals === null ? null : sumsOut(win.totals),
      points: win.points.map((p) => ({
        periodStart: p.periodStart,
        ...(p.from === undefined ? {} : { from: p.from }),
        ...(p.through === undefined ? {} : { through: p.through }),
        ...sumsOut(p),
      })),
      unspentOverOneYear:
        old === null
          ? null
          : {
              asOf: old.asOf,
              height: old.height,
              value: safeAmount(old.valueZat),
              share: share(old.valueZat, old.totalZat),
              bands: old.bands.map((b) => ({ key: b.key, value: safeAmount(b.valueZat) })),
            },
    },
    unknowns: {
      ...(win.totals === null ? { "data.totals": "unmeasured" } : {}),
      ...(old === null ? { "data.unspentOverOneYear": "unmeasured" } : {}),
    },
  };
}

// ------------------------------------------------------------------------------- route

const MEMO_MS = 10 * 60 * 1000;
const STALE_MS = 30 * 60 * 1000;

export interface V1CoinAgeSpentDeps {
  pool: Pool;
  now?: () => number;
  /** Injectable so the HTTP contract is testable without a database. */
  load?: () => Promise<WokenSeries>;
  tip?: () => Promise<number | null>;
}

export function v1CoinAgeSpentRoutes(deps: V1CoinAgeSpentDeps): Hono {
  const app = new Hono();
  const now = deps.now ?? Date.now;
  const load = deps.load ?? (() => loadWokenSeries(deps.pool));
  const tip = deps.tip ?? (() => loadTipHeight(deps.pool));
  const memo = new Cached<{ series: WokenSeries; tip: number | null }>(MEMO_MS, {
    staleMs: STALE_MS,
  });
  /** Each answer for a minute: building one walks its window's days, and the same is asked often. */
  const answers = createKeyedCache({ now, max: 200 });

  app.onError(routeGroupErrors("the chain index could not answer just now; retry shortly"));

  app.get(V1_COIN_AGE_SPENT_PATH, async (c) => {
    const q = c.req.query();
    rejectUnknown(q, ["from", "to", "interval"]);
    const w = parseSeriesWindow(q);
    const echo = { from: w.from, to: w.to, interval: w.interval };
    const body = await answers(JSON.stringify(echo), 60_000, async () => {
      const read = await memo.get(async () => {
        const [series, tipHeight] = await Promise.all([load(), tip()]);
        return { series, tip: tipHeight };
      });
      const built = buildCoinAgeSpent(read.series, w, read.tip);
      return {
        query: echo,
        coverage: built.coverage,
        source: { name: "ShieldedScan", url: `${SITE}/api-docs#analytics-coin-age-spent` },
        basis: COIN_AGE_SPENT_BASIS,
        data: built.data,
        unknowns: built.unknowns,
        asOf: Math.floor(now() / 1000),
      };
    });
    setCache(c, "series");
    return c.json(body);
  });

  return app;
}
