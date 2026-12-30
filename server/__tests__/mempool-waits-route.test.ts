import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import type { MempoolWaitGroup, MempoolWaits } from "@/domain";
import { utcDayFromSeconds } from "@/domain/time";
import { getMempoolWaits } from "@/fixtures/mempool-waits";
import type { MempoolWaitFrame, MempoolWaitWindow } from "../mempool-waits-read";
import {
  V1_MEMPOOL_WAITS_PATH,
  buildMempoolWaits,
  v1MempoolWaitsRoutes,
} from "../v1/mempool-waits";
import type { WindowAdmission } from "../v1/windowed/admission";

/**
 * `/v1/mempool/waits` over injected reads: strict parameters, the echo, the default week, what a
 * null means, the coverage notes, and the cache and gate every window goes through.
 */
const DAY = 86_400;
const d = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000;
const NOW = d("2026-12-20") + 3_600;
const RECORDING = d("2026-12-09") + 47_820;

type Body = ReturnType<typeof buildMempoolWaits>;

interface Opts {
  frame?: MempoolWaitFrame;
  waits?: Partial<MempoolWaits>;
  overallPoint?: MempoolWaitGroup;
  admission?: WindowAdmission;
  fail?: Error;
}

function make(opts: Opts = {}) {
  const load = vi.fn(async (w: { fromTs: number; toTs: number }): Promise<MempoolWaitWindow> => {
    if (opts.fail) throw opts.fail;
    const base = getMempoolWaits(NOW);
    return {
      waits: {
        ...base,
        from: utcDayFromSeconds(w.fromTs),
        to: utcDayFromSeconds(w.toTs),
        recordingSince: RECORDING,
        ...opts.waits,
      },
      tail: { over: [9, 3, 1, 0, 0], longestSeconds: 745 },
      points: [{ periodStart: w.fromTs, overall: opts.overallPoint ?? base.overall }],
    };
  });
  const app = v1MempoolWaitsRoutes({
    pool: {} as Pool,
    now: () => NOW * 1000,
    frame: async () => opts.frame ?? { recordingSince: RECORDING, newestFinalDay: d("2026-12-18") },
    load,
    ...(opts.admission ? { admission: opts.admission } : {}),
  });
  const get = async (query = "") => {
    const res = await app.request(`${V1_MEMPOOL_WAITS_PATH}${query}`);
    return { res, status: res.status, body: (await res.json()) as Body };
  };
  return { get, load };
}

const few = (n: number): MempoolWaitGroup => ({
  transactions: n,
  p10Seconds: null,
  medianSeconds: null,
  p90Seconds: null,
  p99Seconds: null,
  nextBlock: 1,
  withinTwoBlocks: 1,
});

describe("/v1/mempool/waits", () => {
  it("answers the seven days to the newest final one when no window is given", async () => {
    const { get } = make();
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.query).toEqual({ from: null, to: null, interval: "month" });
    expect(body.data.window).toEqual({ from: "2026-12-12", to: "2026-12-19", toExclusive: true });
    expect(body.data.totals.overall.waitSeconds).toEqual({ p10: 9, median: 33, p90: 80, p99: 144 });
    expect(body.data.totals.overall.waitedOver).toEqual({
      seconds60: 9,
      seconds300: 3,
      seconds600: 1,
      seconds1800: 0,
      seconds3600: 0,
      longestSeconds: 745,
    });
    expect(body.data.totals.overall.minedInNextBlock).toEqual({
      pct: 65.1,
      numerator: 21_140,
      denominator: 32_473,
    });
    expect(Object.keys(body.data.totals.byFeeTier)).toEqual([
      "under1000",
      "from1000To4999",
      "from5000",
      "unknown",
    ]);
    expect(Object.keys(body.data.totals.byKind)).toEqual(["transparent", "mixed", "fullyShielded"]);
    expect(body.data.points[0]!.periodStart).toBe("2026-12-12");
    expect(body.asOf).toBe(NOW);
  });

  it("echoes the window asked for, and refuses a parameter it does not know or cannot read", async () => {
    const { get, load } = make();
    const r = await get("?from=2026-12-10&to=2026-12-12&interval=day");
    expect(r.body.query).toEqual({ from: "2026-12-10", to: "2026-12-12", interval: "day" });
    expect(load.mock.calls[0]![0]).toEqual({
      fromTs: d("2026-12-10"),
      toTs: d("2026-12-12"),
      interval: "day",
    });
    for (const bad of [
      "?tier=5000",
      "?from=2026-02-31",
      "?interval=hour",
      "?from=2026-12-12&to=2026-12-10",
    ])
      expect((await get(bad)).status, bad).toBe(400);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("takes an open edge from the recording, never from before it or past today", async () => {
    const { get, load } = make();
    await get("?to=2026-12-15");
    await get("?from=2026-12-15");
    const windows = load.mock.calls.map(([w]) => [w.fromTs, w.toTs]);
    expect(windows).toEqual([
      [d("2026-12-09"), d("2026-12-15")],
      [d("2026-12-15"), d("2026-12-21")],
    ]);
  });

  it("says a group too small to state is indeterminate, and never draws it as a figure", async () => {
    const base = getMempoolWaits(NOW);
    const { get } = make({
      waits: { byFeeTier: { ...base.byFeeTier, "under-1000": few(99) } },
      overallPoint: few(12),
    });
    const { body } = await get();
    const t = body.data.totals.byFeeTier.under1000!;
    expect(t.transactions).toBe(99);
    expect(t.waitSeconds).toEqual({ p10: null, median: null, p90: null, p99: null });
    expect(t.minedInNextBlock).toBeNull();
    // Twelve arrivals are too few for a share as well.
    expect(t.arrivals).toEqual({ seen: 12, leftUnmined: 8, stillHeld: 0, unminedShare: null });
    for (const path of [
      "data.totals.byFeeTier.under1000.waitSeconds.median",
      "data.totals.byFeeTier.under1000.minedInNextBlock",
      "data.totals.byFeeTier.under1000.arrivals.unminedShare",
      "data.points.0.overall.waitSeconds.median",
    ])
      expect(body.unknowns[path], path).toBe("indeterminate");
    expect(body.unknowns["data.totals.overall.waitSeconds.median"]).toBeUndefined();
  });

  it("answers a window before the recording as unmeasured, never as zeros", async () => {
    const empty = few(0);
    const none = { seen: 0, leftUnmined: 0, stillHeld: 0 };
    const { get } = make({
      waits: {
        coverage: null,
        daysExpected: 0,
        daysComputed: 0,
        daysFinal: 0,
        overall: { ...empty, nextBlock: 0, withinTwoBlocks: 0 },
        byFeeTier: { "under-1000": empty, "1000-4999": empty, "5000-plus": empty, unknown: empty },
        byKind: { transparent: empty, mixed: empty, shielded: empty },
        arrivals: none,
        arrivalsByFeeTier: {
          "under-1000": none,
          "1000-4999": none,
          "5000-plus": none,
          unknown: none,
        },
      },
    });
    const { body } = await get("?from=2025-01-01&to=2025-02-01");
    expect(body.coverage.blocks).toBeNull();
    expect(body.data.totals.overall).toMatchObject({
      transactions: null,
      waitedOver: null,
      arrivals: null,
    });
    expect(body.unknowns).toMatchObject({
      "coverage.blocks": "unmeasured",
      "data.totals.overall.transactions": "unmeasured",
      "data.totals.overall.waitSeconds.median": "unmeasured",
      "data.totals.overall.arrivals": "unmeasured",
      "data.totals.overall.waitedOver": "unmeasured",
    });
    expect(body.coverage.notes.join(" ")).toMatch(/Recording began at 2026-12-09T13:17:00Z/);
    expect(JSON.stringify(body.data.totals)).not.toMatch(/:0\b/);
  });

  it("counts the uncovered blocks by reason and says the window is partial", async () => {
    const { body } = await make().get();
    expect(body.coverage.status).toBe("partial");
    expect(body.coverage.blocks).toEqual({
      total: 24_192,
      covered: 22_003,
      uncovered: { tipNotSeen: 776, notWatching: 1_370, lateIndexing: 43, noStamp: 0 },
    });
    expect(body.coverage.notes).toEqual([
      "2,189 of 24,192 blocks are not covered; their 3,322 transactions are in no wait below.",
    ]);
    const c = getMempoolWaits(NOW).coverage!;
    const whole = await make({
      waits: { coverage: { ...c, blocksCovered: c.blocks, transactionsCovered: c.transactions } },
    }).get();
    expect(whole.body.coverage).toMatchObject({ status: "complete", notes: [] });
    const today = await make({ waits: { daysComputed: 2, daysExpected: 2, daysFinal: 0 } }).get(
      "?from=2026-12-19",
    );
    expect(today.body.coverage.notes.join(" ")).toMatch(/today's unfinished UTC day/);
    expect(today.body.coverage.notes.join(" ")).toMatch(/1 day\(s\) just ended and may still/);
  });

  it("runs one window once, and keeps a settled one longer than an open one", async () => {
    const { get, load } = make({ waits: { daysFinal: 3, daysExpected: 3 } });
    const q = "?from=2026-12-10&to=2026-12-13";
    const [a] = await Promise.all([get(q), get(q)]);
    await get(q);
    expect(load).toHaveBeenCalledTimes(1);
    const open = await get("?from=2026-12-10");
    const age = (r: Response) => Number(/max-age=(\d+)/.exec(r.headers.get("cache-control")!)![1]);
    expect(age(a.res)).toBeGreaterThan(age(open.res));
  });

  it("goes through the admission gate, and a failed read is a 503 that is not kept", async () => {
    let admitted = 0;
    const { get } = make({
      admission: (work) => {
        admitted += 1;
        return work();
      },
    });
    await get();
    await get();
    expect(admitted).toBe(1);

    const down = make({ fail: Object.assign(new Error("timeout"), { code: "57014" }) });
    expect((await down.get()).status).toBe(503);
    expect((await down.get()).status).toBe(503);
    expect(down.load).toHaveBeenCalledTimes(2);
  });

  it("turns a window away once the queue is full as busy, with when to retry", async () => {
    vi.useFakeTimers();
    try {
      let release = () => {};
      const held = new Promise<void>((r) => (release = r));
      const app = v1MempoolWaitsRoutes({
        pool: {} as Pool,
        now: () => NOW * 1000,
        frame: async () => ({ recordingSince: d("2026-12-09"), newestFinalDay: d("2026-12-18") }),
        load: async () => {
          await held;
          return {
            waits: getMempoolWaits(NOW),
            tail: { over: [0, 0, 0, 0, 0], longestSeconds: null },
            points: [],
          };
        },
      });
      const ask = (i: number) =>
        app.request(
          `${V1_MEMPOOL_WAITS_PATH}?from=${utcDayFromSeconds(d("2026-12-01") - i * DAY)}`,
        );
      // Two run, eight wait: the eleventh has nowhere to stand.
      const first = Array.from({ length: 10 }, (_, i) => ask(i));
      await vi.advanceTimersByTimeAsync(0);
      const busy = await ask(10);
      expect(busy.status).toBe(503);
      expect(busy.headers.get("retry-after")).toBe("10");
      release();
      await vi.advanceTimersByTimeAsync(0);
      expect((await Promise.all(first)).map((r) => r.status)).toEqual(Array(10).fill(200));
    } finally {
      vi.useRealTimers();
    }
  });
});
