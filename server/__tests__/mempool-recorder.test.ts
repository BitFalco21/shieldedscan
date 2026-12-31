import { describe, expect, it } from "vitest";
import type { RpcTransaction } from "@/data/chain/rpc-types";
import {
  ACTIONS_MAX_ATTEMPTS,
  ACTIONS_PER_RUN,
  ACTIONS_QUEUE_MAX,
  MempoolRecorder,
  PRUNE_BATCH,
  SIDES_EVERY_MS,
  SPAN_GAP_SEC,
  UPSERT_CHUNK,
  isConnectionLoss,
  mempoolRecorderPool,
  type MempoolRecorderStore,
  type MempoolRow,
  type RawMempoolEntry,
} from "../mempool-recorder";
import type { MempoolKind } from "../mempool-kind";
import { KEEP_AFTER_GONE_SEC, type TransparentSide } from "../mempool-transparent";

/**
 * The recorder's loop with a fake node and a store that records what it was asked to do. What the
 * SQL then does with it (earliest first-seen, the generated fee, the coverage view) is held by the
 * real-Postgres suite, `mempool-recorder-db.test.ts`.
 */

const T0 = 1_800_000_000;
const id = (n: number) => n.toString(16).padStart(64, "0");

class FakeStore implements MempoolRecorderStore {
  spans: { id: number; startedAt: number; lastPollAt: number; polls: number; closed: boolean }[] =
    [];
  rows: MempoolRow[][] = [];
  gone: { txids: string[]; goneAt: number; tip: number; exact: boolean }[] = [];
  unlisted: { listed: string[]; goneAt: number }[] = [];
  tips: { hash: string; height: number; seenAt: number }[] = [];
  actions: { txid: string; actions: number }[] = [];
  kinds: { txid: string; kind: MempoolKind }[] = [];
  failUpsert = 0;
  failActions = 0;
  /** Thrown by every kinds write while set. */
  kindsError: Error | null = null;
  /** What the next upsert throws, once. */
  upsertError: Error | null = null;
  /** Fail the upsert whose chunk starts with this txid, once. */
  failChunkAt: string | null = null;
  unknown: string[] = [];
  /** Span ids given out; a lost row's id is never given again. */
  opened = 0;
  /** Thrown by every call while set: the statement after a span's open, and a pass's last one. */
  unlistedError: Error | null = null;
  heartbeatError: Error | null = null;

  async openSpan(startedAt: number) {
    for (const s of this.spans) s.closed = true;
    this.opened += 1;
    this.spans.push({
      id: this.opened,
      startedAt,
      lastPollAt: startedAt,
      polls: 0,
      closed: false,
    });
    return this.opened;
  }
  async restartSpan(spanId: number, startedAt: number) {
    for (const s of this.spans) if (s.id !== spanId) s.closed = true;
    const span = this.spans.find((s) => s.id === spanId);
    if (span === undefined) return false;
    Object.assign(span, { startedAt, lastPollAt: startedAt, polls: 0, closed: false });
    return true;
  }
  async heartbeat(spanId: number, lastPollAt: number, polls: number, storedPolls: number) {
    if (this.heartbeatError !== null) throw this.heartbeatError;
    const span = this.spans.find((s) => s.id === spanId);
    if (span === undefined || span.polls < storedPolls) return false;
    Object.assign(span, { lastPollAt, polls });
    return true;
  }
  async closeSpan(spanId: number) {
    this.spans.find((s) => s.id === spanId)!.closed = true;
  }
  async upsert(rows: MempoolRow[]) {
    if (this.upsertError !== null) {
      const error = this.upsertError;
      this.upsertError = null;
      throw error;
    }
    if (this.failUpsert > 0) {
      this.failUpsert -= 1;
      throw new Error("db down");
    }
    if (this.failChunkAt !== null && rows[0]?.txid === this.failChunkAt) {
      this.failChunkAt = null;
      throw new Error("statement timeout");
    }
    this.rows.push(rows);
    const known = new Set(this.actions.map((a) => a.txid));
    return rows.map((r) => r.txid).filter((t) => !known.has(t));
  }
  async markGone(txids: string[], goneAt: number, tip: number, exact: boolean) {
    this.gone.push({ txids, goneAt, tip, exact });
  }
  async needingBody() {
    return this.unknown;
  }
  async markUnlistedGone(listed: string[], goneAt: number) {
    if (this.unlistedError !== null) throw this.unlistedError;
    this.unlisted.push({ listed, goneAt });
  }
  async recordTip(hash: string, height: number, seenAt: number) {
    this.tips.push({ hash, height, seenAt });
  }
  async setActions(rows: { txid: string; actions: number }[]) {
    if (this.failActions > 0) {
      this.failActions -= 1;
      throw new Error("db down");
    }
    this.actions.push(...rows);
  }
  async setKinds(rows: { txid: string; kind: MempoolKind }[]) {
    if (this.kindsError !== null) throw this.kindsError;
    this.kinds.push(...rows);
  }
  sides: { txid: string; side: TransparentSide }[] = [];
  /** Thrown by every call about transparent sides while set. */
  sidesError: Error | null = null;
  sideless: string[] = [];
  pruned: number[] = [];
  async setSides(rows: { txid: string; side: TransparentSide }[]) {
    if (this.sidesError !== null) throw this.sidesError;
    this.sides.push(...rows);
  }
  async withoutSide(limit: number) {
    if (this.sidesError !== null) throw this.sidesError;
    return this.sideless.slice(0, limit);
  }
  async pruneSides(goneBefore: number) {
    this.pruned.push(goneBefore);
  }
  forgotten: number[] = [];
  toForget: number[] = [];
  async pruneGone(goneBefore: number) {
    this.forgotten.push(goneBefore);
    return this.toForget.shift() ?? 0;
  }
}

/** A body with `n` Orchard actions and no transparent side: `n` logical actions. */
function body(n: number): RpcTransaction {
  return {
    txid: id(0),
    size: 0,
    version: 5,
    locktime: 0,
    expiryheight: 0,
    vin: [],
    vout: [],
    vjoinsplit: [],
    vShieldedSpend: [],
    vShieldedOutput: [],
    valueBalanceZat: 0,
    orchard: { actions: Array.from({ length: n }, () => ({})), valueBalanceZat: 0 },
  };
}

function harness(keepGoneSec?: number) {
  let clockMs = T0 * 1000;
  let mempool: Record<string, RawMempoolEntry> = {};
  let tip = { height: 100, hash: "h100" };
  let nodeDown = false;
  let bodies: (txid: string) => Promise<RpcTransaction> = async () => body(3);
  const logs: string[] = [];
  const store = new FakeStore();
  const recorder = new MempoolRecorder({
    rpc: {
      mempool: async () => {
        if (nodeDown) throw new Error("node down");
        return mempool;
      },
      tip: async () => tip,
      transaction: (txid) => bodies(txid),
    },
    store,
    keepGoneSec,
    log: (m) => logs.push(m),
    now: () => clockMs,
  });
  return {
    recorder,
    store,
    logs,
    set mempool(m: Record<string, RawMempoolEntry>) {
      mempool = m;
    },
    set tip(t: { height: number; hash: string }) {
      tip = t;
    },
    set nodeDown(d: boolean) {
      nodeDown = d;
    },
    set bodies(b: (txid: string) => Promise<RpcTransaction>) {
      bodies = b;
    },
    advance(seconds: number) {
      clockMs += seconds * 1000;
    },
    get nowSec() {
      return Math.floor(clockMs / 1000);
    },
  };
}

const entry = (
  time: number | undefined,
  extra: Partial<RawMempoolEntry> = {},
): RawMempoolEntry => ({
  size: 2_000,
  fee: 0.0001,
  time,
  height: 100,
  ...extra,
});

describe("mempool recorder", () => {
  it("forgets departed transactions where told to, faster while behind, and never otherwise", async () => {
    const forgetful = harness(86_400);
    const keeping = harness();
    // A full batch says there are more: the next pass goes on, and only then does a minute go by.
    forgetful.store.toForget = [PRUNE_BATCH, 3];
    for (const h of [forgetful, keeping]) {
      for (const seconds of [0, 3, 3, 57]) {
        h.advance(seconds);
        await h.recorder.pass();
      }
    }
    const now = forgetful.nowSec - 86_400;
    expect(forgetful.store.forgotten).toEqual([now - 63, now - 60, now]);
    expect(keeping.store.forgotten).toEqual([]);
  });

  it("writes a burst once, with the node's time as first seen, and nothing per poll after", async () => {
    const h = harness();
    await h.recorder.pass(); // span opens on an empty mempool
    h.advance(3);
    h.mempool = Object.fromEntries(
      Array.from({ length: 500 }, (_, i) => [id(i), entry(h.nowSec - 1)]),
    );
    await h.recorder.pass();
    h.advance(3);
    await h.recorder.pass();
    h.advance(3);
    await h.recorder.pass();

    expect(h.store.spans).toHaveLength(1);
    expect(h.store.rows).toHaveLength(1);
    expect(h.store.rows[0]).toHaveLength(500);
    expect(h.store.rows[0]![0]).toMatchObject({
      firstSeen: T0 + 2,
      firstPolledAt: T0 + 3,
      censoredReason: null,
      sizeBytes: 2_000,
      feeZat: 10_000,
      entryHeight: 100,
    });
    expect(h.store.spans[0]).toMatchObject({ polls: 4, lastPollAt: T0 + 9 });
    expect(h.recorder.queued).toBe(500);
  });

  it("censors, never drops, an entry with a missing or zero time", async () => {
    const h = harness();
    await h.recorder.pass();
    h.advance(3);
    h.mempool = { [id(1)]: entry(undefined), [id(2)]: entry(0), [id(3)]: {} };
    await h.recorder.pass();
    const rows = h.store.rows[0]!;
    expect(rows.map((r) => r.censoredReason)).toEqual([
      "no-node-time",
      "no-node-time",
      "no-node-time",
    ]);
    expect(rows.map((r) => r.firstSeen)).toEqual([null, null, null]);
    expect(rows[2]).toMatchObject({ sizeBytes: null, feeZat: null, entryHeight: null });
  });

  it("censors an entry the node accepted before the span began, in the first span too", async () => {
    const h = harness();
    h.mempool = { [id(1)]: entry(T0 - 40), [id(2)]: entry(T0) };
    await h.recorder.pass();
    expect(h.store.rows[0]!.map((r) => r.censoredReason)).toEqual(["present-before-watch", null]);
  });

  it("marks a departure once, at the poll it was first absent from, with the tip then", async () => {
    const h = harness();
    h.mempool = { [id(1)]: entry(T0), [id(2)]: entry(T0) };
    await h.recorder.pass();
    h.advance(3);
    h.mempool = { [id(2)]: entry(T0) };
    h.tip = { height: 101, hash: "h101" };
    await h.recorder.pass();
    h.advance(3);
    await h.recorder.pass();
    expect(h.store.gone).toEqual([{ txids: [id(1)], goneAt: T0 + 3, tip: 101, exact: true }]);
    expect(h.store.tips.map((t) => [t.hash, t.seenAt])).toEqual([
      ["h100", T0],
      ["h101", T0 + 3],
    ]);
  });

  it("records each new tip once, a same-height reorg as its own hash", async () => {
    const h = harness();
    await h.recorder.pass();
    h.advance(3);
    await h.recorder.pass();
    h.tip = { height: 100, hash: "h100b" };
    h.advance(3);
    await h.recorder.pass();
    expect(h.store.tips.map((t) => t.hash)).toEqual(["h100", "h100b"]);
  });

  it("writes a re-admitted transaction again, for the store to keep its earliest time", async () => {
    const h = harness();
    h.mempool = { [id(1)]: entry(T0) };
    await h.recorder.pass();
    h.advance(3);
    h.mempool = {};
    await h.recorder.pass(); // mined
    h.advance(3);
    h.mempool = { [id(1)]: entry(T0 + 5) }; // a reorg put it back with a new time
    await h.recorder.pass();
    expect(h.store.spans).toHaveLength(1);
    expect(h.store.rows.map((b) => b.map((r) => r.firstSeen))).toEqual([[T0], [T0 + 5]]);
  });

  it("keeps the span through a short outage and closes it after the gap", async () => {
    const h = harness();
    h.mempool = { [id(1)]: entry(T0) };
    await h.recorder.pass();
    h.nodeDown = true;
    h.advance(3);
    await h.recorder.pass();
    h.advance(3);
    await h.recorder.pass();
    expect(h.store.spans[0]!.closed).toBe(false); // 6 s without a success: still watching
    h.advance(SPAN_GAP_SEC - 5);
    await h.recorder.pass();
    expect(h.store.spans[0]!.closed).toBe(true); // 11 s: a gap
    expect(h.recorder.spanId).toBeNull();

    // Back: a new span; whatever left meanwhile is gone inexactly, and anything accepted during
    // the gap is censored, whether or not we held it before.
    h.nodeDown = false;
    h.advance(3);
    h.mempool = { [id(1)]: entry(T0), [id(2)]: entry(T0 + 8) };
    await h.recorder.pass();
    expect(h.store.spans).toHaveLength(2);
    expect(h.store.spans[1]!.startedAt).toBe(T0 + 14);
    expect(h.store.unlisted).toEqual([
      { listed: [id(1)], goneAt: T0 },
      { listed: [id(1), id(2)], goneAt: T0 + 14 },
    ]);
    expect(h.store.rows[1]!.map((r) => [r.txid, r.censoredReason, r.spanId])).toEqual([
      [id(1), "present-before-watch", 2],
      [id(2), "present-before-watch", 2],
    ]);
  });

  it("does not hold an open span through a failed database write past the gap", async () => {
    const h = harness();
    await h.recorder.pass();
    h.mempool = { [id(1)]: entry(T0 + 2) };
    h.store.failUpsert = 5;
    for (let i = 0; i < 4; i += 1) {
      h.advance(3);
      await h.recorder.pass();
    }
    expect(h.store.spans[0]!.closed).toBe(true);
    // The write is retried on recovery, not lost.
    h.advance(3);
    h.store.failUpsert = 0;
    await h.recorder.pass();
    expect(h.store.rows.flat().map((r) => r.txid)).toEqual([id(1)]);
  });

  it("never lets a slow node's bodies hold up the poll", async () => {
    const h = harness();
    h.bodies = () => new Promise(() => {}); // never answers
    h.mempool = { [id(1)]: entry(T0) };
    await h.recorder.pass();
    const draining = h.recorder.drainActions(); // stuck on the first body
    h.advance(3);
    h.mempool = { [id(1)]: entry(T0), [id(2)]: entry(T0 + 2) };
    await h.recorder.pass();
    h.advance(3);
    h.mempool = {};
    await h.recorder.pass();
    expect(h.store.rows.flat().map((r) => r.txid)).toEqual([id(1), id(2)]);
    expect(h.store.gone).toHaveLength(1);
    expect(h.store.spans[0]!.polls).toBe(3);
    void draining;
  });

  it("fills actions from the queue, a bounded number per run", async () => {
    const h = harness();
    h.mempool = Object.fromEntries(
      Array.from({ length: ACTIONS_PER_RUN + 3 }, (_, i) => [id(i), entry(T0)]),
    );
    await h.recorder.pass();
    await h.recorder.drainActions();
    expect(h.store.actions).toHaveLength(ACTIONS_PER_RUN);
    expect(h.store.actions[0]).toEqual({ txid: id(0), actions: 3 });
    await h.recorder.drainActions();
    expect(h.store.actions).toHaveLength(ACTIONS_PER_RUN + 3);
    expect(h.recorder.queued).toBe(0);
  });

  it("gives up on a body after its attempts, leaving the actions unknown", async () => {
    const h = harness();
    let calls = 0;
    h.bodies = async () => {
      calls += 1;
      throw new Error("No such mempool or blockchain transaction");
    };
    h.mempool = { [id(1)]: entry(T0) };
    await h.recorder.pass();
    for (let i = 0; i < ACTIONS_MAX_ATTEMPTS + 2; i += 1) await h.recorder.drainActions();
    expect(calls).toBe(ACTIONS_MAX_ATTEMPTS);
    expect(h.store.actions).toEqual([]);
    expect(h.recorder.queued).toBe(0);
  });

  it("stores nothing for a body whose actions cannot be known", async () => {
    const h = harness();
    h.bodies = async () => ({ ...body(0), vin: [{ txid: id(9), vout: 0, sequence: 0 }] });
    h.mempool = { [id(1)]: entry(T0) };
    await h.recorder.pass();
    await h.recorder.drainActions();
    expect(h.store.actions).toEqual([]);
    expect(h.recorder.queued).toBe(0);
  });

  it("retries an actions write that failed", async () => {
    const h = harness();
    h.mempool = { [id(1)]: entry(T0) };
    await h.recorder.pass();
    h.store.failActions = 1;
    await h.recorder.drainActions();
    expect(h.store.actions).toEqual([]);
    await h.recorder.drainActions();
    expect(h.store.actions).toEqual([{ txid: id(1), actions: 3 }]);
  });

  describe("the transparent side, from the same body", () => {
    const paying = (): RpcTransaction => ({
      ...body(0),
      vin: [{ txid: id(8), vout: 3, sequence: 0 }],
      vout: [
        {
          n: 0,
          valueZat: 1,
          scriptPubKey: { type: "pubkeyhash", addresses: ["t1a"], hex: "" },
        },
        {
          n: 1,
          valueZat: 2,
          scriptPubKey: { type: "multisig", addresses: ["t1a", "t1b"], hex: "" },
        },
      ],
    });

    it("stores what is spent and who is paid, and nobody where a script names several", async () => {
      const h = harness();
      h.bodies = async () => paying();
      h.mempool = { [id(1)]: entry(T0) };
      await h.recorder.pass();
      await h.recorder.drainActions();
      expect(h.store.sides).toEqual([
        {
          txid: id(1),
          side: {
            spends: [[id(8), 3]],
            pays: [
              [0, "t1a", 1],
              [1, null, 2],
            ],
          },
        },
      ]);
    });

    it("stores an empty side for a shielded one: read, and nothing there", async () => {
      const h = harness();
      h.mempool = { [id(1)]: entry(T0) };
      await h.recorder.pass();
      await h.recorder.drainActions();
      expect(h.store.sides).toEqual([{ txid: id(1), side: { spends: [], pays: [] } }]);
    });

    it("asks again for the held ones it never got, and drops old ones, every so often", async () => {
      const h = harness();
      let down = true;
      h.bodies = async () => {
        if (down) throw new Error("timeout");
        return paying();
      };
      h.mempool = { [id(1)]: entry(T0) };
      await h.recorder.pass();
      for (let i = 0; i < ACTIONS_MAX_ATTEMPTS; i += 1) await h.recorder.drainActions();
      expect(h.recorder.queued).toBe(0);
      down = false;
      h.store.sideless = [id(1)];
      h.advance(3);
      await h.recorder.pass();
      expect(h.recorder.queued).toBe(0);
      h.advance(SIDES_EVERY_MS / 1000);
      await h.recorder.pass();
      expect(h.store.pruned).toEqual([T0, h.nowSec].map((at) => at - KEEP_AFTER_GONE_SEC));
      await h.recorder.drainActions();
      expect(h.store.sides).toHaveLength(1);
    });

    it("leaves the upkeep to a later pass after a slow one, but not for ever", async () => {
      const h = harness();
      await h.recorder.pass();
      const upsert = h.store.heartbeat.bind(h.store);
      h.store.heartbeat = async (...args) => {
        h.advance(2);
        return upsert(...args);
      };
      const passes = async (seconds: number) => {
        for (const until = h.nowSec + seconds; h.nowSec < until; h.advance(1))
          await h.recorder.pass();
      };
      await passes(500);
      expect(h.store.pruned).toHaveLength(1);
      await passes(200);
      expect(h.store.pruned).toHaveLength(2);
    });

    it("costs neither the pass nor the kind when the table is missing, and no second fetch", async () => {
      const h = harness();
      h.store.sidesError = Object.assign(new Error("no table"), { code: "42P01" });
      h.mempool = { [id(1)]: entry(T0) };
      await h.recorder.pass();
      await h.recorder.drainActions();
      expect(h.store.kinds).toHaveLength(1);
      expect(h.store.spans[0]!.polls).toBe(1);
      expect(h.recorder.queued).toBe(0);
    });
  });

  it("reads the tip after the listing, so what a block took is at or below it", async () => {
    const order: string[] = [];
    const recorder = new MempoolRecorder({
      rpc: {
        mempool: async () => {
          await new Promise((resolve) => setTimeout(resolve, 5));
          order.push("listing");
          return {};
        },
        tip: async () => {
          order.push("tip");
          return { height: 1, hash: "h" };
        },
        transaction: async () => body(1),
      },
      store: new FakeStore(),
      log: () => undefined,
    });
    await recorder.pass();
    expect(order).toEqual(["listing", "tip"]);
  });

  describe("the privacy kind, from the body fetched for the actions", () => {
    const transparent = (): RpcTransaction => ({
      ...body(0),
      vin: [{ txid: id(9), vout: 0, sequence: 0, scriptSig: { hex: "00" } }],
    });

    it("is stored with the actions, from one fetch per transaction", async () => {
      const h = harness();
      let fetches = 0;
      h.bodies = async (txid) => {
        fetches += 1;
        if (txid === id(1)) return transparent();
        if (txid === id(2)) return { ...transparent(), orchard: body(2).orchard };
        return body(2);
      };
      h.mempool = { [id(1)]: entry(T0), [id(2)]: entry(T0), [id(3)]: entry(T0) };
      await h.recorder.pass();
      await h.recorder.drainActions();
      expect(h.store.kinds).toEqual([
        { txid: id(1), kind: "transparent" },
        { txid: id(2), kind: "mixed" },
        { txid: id(3), kind: "shielded" },
      ]);
      expect(h.store.actions).toHaveLength(3);
      expect(fetches).toBe(3);
    });

    it("is stored where the actions cannot be known", async () => {
      const h = harness();
      h.bodies = async () => ({ ...body(0), vin: [{ txid: id(9), vout: 0, sequence: 0 }] });
      h.mempool = { [id(1)]: entry(T0) };
      await h.recorder.pass();
      await h.recorder.drainActions();
      expect(h.store.actions).toEqual([]);
      expect(h.store.kinds).toEqual([{ txid: id(1), kind: "transparent" }]);
    });

    it("stays unknown for a body that cannot be classified, and never becomes a default", async () => {
      const h = harness();
      // No `orchard` object at all: the parser refuses the shape.
      h.bodies = async () => ({ ...body(0), orchard: undefined }) as unknown as RpcTransaction;
      h.mempool = { [id(1)]: entry(T0) };
      await h.recorder.pass();
      await h.recorder.drainActions();
      expect(h.store.kinds).toEqual([]);
      expect(h.store.actions).toEqual([{ txid: id(1), actions: 0 }]);
      expect(h.recorder.queued).toBe(0);
    });

    it("is retried when its write fails, without losing the actions", async () => {
      const h = harness();
      h.mempool = { [id(1)]: entry(T0) };
      await h.recorder.pass();
      h.store.kindsError = new Error("statement timeout");
      await h.recorder.drainActions();
      expect(h.store.actions).toEqual([{ txid: id(1), actions: 3 }]);
      h.store.kindsError = null;
      await h.recorder.drainActions();
      expect(h.store.kinds).toEqual([{ txid: id(1), kind: "shielded" }]);
      expect(h.recorder.queued).toBe(0);
    });

    it("costs no repeated fetch while the column does not exist, and says so", async () => {
      const h = harness();
      h.mempool = { [id(1)]: entry(T0) };
      await h.recorder.pass();
      h.store.kindsError = Object.assign(new Error('column "kind" does not exist'), {
        code: "42703",
      });
      await h.recorder.drainActions();
      expect(h.store.actions).toEqual([{ txid: id(1), actions: 3 }]);
      expect(h.recorder.queued).toBe(0);
      expect(h.logs.some((l) => l.includes('column "kind" does not exist'))).toBe(true);
    });
  });

  it("bounds the actions queue and says so", async () => {
    const h = harness();
    h.mempool = Object.fromEntries(
      Array.from({ length: ACTIONS_QUEUE_MAX + 10 }, (_, i) => [id(i), entry(T0)]),
    );
    await h.recorder.pass();
    expect(h.recorder.queued).toBe(ACTIONS_QUEUE_MAX);
    expect(h.store.rows.flat()).toHaveLength(ACTIONS_QUEUE_MAX + 10);
    expect(h.logs.some((l) => l.includes("actions queue full"))).toBe(true);
  });

  it("treats a malformed node answer as a failed read, never an empty mempool", async () => {
    const h = harness();
    h.mempool = { [id(1)]: entry(T0) };
    await h.recorder.pass();
    h.advance(3);
    h.mempool = [] as unknown as Record<string, RawMempoolEntry>;
    await h.recorder.pass();
    expect(h.store.gone).toEqual([]);
    expect(h.store.spans[0]!.polls).toBe(1);
  });

  it("leaves one span row, not one per pass, through a long run of failed writes", async () => {
    const h = harness();
    await h.recorder.pass();
    h.mempool = { [id(1)]: entry(T0 + 2) };
    h.store.failUpsert = 1_000;
    for (let i = 0; i < 20; i += 1) {
      h.advance(3);
      await h.recorder.pass();
    }
    // The first span, and one more that never completed a pass and is reused on every retry.
    expect(h.store.spans).toHaveLength(2);
    h.store.failUpsert = 0;
    h.advance(3);
    await h.recorder.pass();
    expect(h.store.spans).toHaveLength(2);
    expect(h.store.spans[1]).toMatchObject({ polls: 1, closed: false });
  });

  it("marks a departure inexact when the pass before it failed", async () => {
    const h = harness();
    h.mempool = { [id(1)]: entry(T0), [id(2)]: entry(T0) };
    await h.recorder.pass();
    h.nodeDown = true;
    h.advance(3);
    await h.recorder.pass();
    h.nodeDown = false;
    h.advance(3);
    h.mempool = { [id(2)]: entry(T0) };
    await h.recorder.pass();
    h.advance(3);
    h.mempool = {};
    await h.recorder.pass();
    expect(h.store.gone.map((g) => [g.txids, g.exact])).toEqual([
      [[id(1)], false],
      [[id(2)], true],
    ]);
  });

  it("writes a large burst in chunks, keeping what earlier chunks wrote", async () => {
    const h = harness();
    const ids = Array.from({ length: 2 * UPSERT_CHUNK + 500 }, (_, i) => id(i));
    h.mempool = Object.fromEntries(ids.map((t) => [t, entry(T0)]));
    h.store.failChunkAt = ids[2 * UPSERT_CHUNK]!;
    await h.recorder.pass(); // the third chunk times out
    h.advance(3);
    await h.recorder.pass(); // only that chunk is written again
    expect(h.store.rows.map((r) => r.length)).toEqual([UPSERT_CHUNK, UPSERT_CHUNK, 500]);
    expect(new Set(h.store.rows.flat().map((r) => r.txid)).size).toBe(ids.length);
  });

  it("queues the recent rows a restart left without actions", async () => {
    const h = harness();
    h.store.unknown = [id(7), id(8)];
    await h.recorder.sweepNeedingBody();
    expect(h.recorder.queued).toBe(2);
    await h.recorder.drainActions();
    expect(h.store.actions.map((a) => a.txid)).toEqual([id(7), id(8)]);
  });

  it("bounds every query of its pool on the client too", () => {
    expect(mempoolRecorderPool(undefined).options).toMatchObject({
      max: 2,
      statement_timeout: 2_000,
      query_timeout: 5_000,
    });
  });

  it("drops the span and lists everything again when a write loses the connection", async () => {
    const h = harness();
    h.mempool = { [id(1)]: entry(T0) };
    await h.recorder.pass();
    h.advance(3);
    h.mempool = { [id(1)]: entry(T0), [id(2)]: entry(T0 + 2) };
    h.store.upsertError = new Error("Connection terminated unexpectedly");
    await h.recorder.pass();
    expect(h.recorder.spanId).toBeNull(); // at once, not after the gap

    h.advance(3);
    await h.recorder.pass();
    expect(h.store.spans).toHaveLength(2);
    // The first row's insert may have been lost with the connection: it is written again, and
    // neither arrival is claimed as watched by the new span.
    expect(h.store.rows.at(-1)!.map((r) => [r.txid, r.censoredReason, r.spanId])).toEqual([
      [id(1), "present-before-watch", 2],
      [id(2), "present-before-watch", 2],
    ]);
    // So is the tip.
    expect(h.store.tips.map((t) => t.hash)).toEqual(["h100", "h100"]);
  });

  it("drops the span when the pool reports a lost idle connection", async () => {
    const h = harness();
    h.mempool = { [id(1)]: entry(T0) };
    await h.recorder.pass();
    h.recorder.connectionLost();
    h.advance(3);
    await h.recorder.pass();
    expect(h.store.spans).toHaveLength(2);
    expect(h.store.rows).toHaveLength(2);
    // Once: the next pass carries on in the new span.
    h.advance(3);
    await h.recorder.pass();
    expect(h.store.spans).toHaveLength(2);
  });

  it.each([
    ["missing", (h: ReturnType<typeof harness>) => void h.store.spans.pop()],
    [
      "behind its last heartbeat",
      (h: ReturnType<typeof harness>) => void (h.store.spans[0]!.polls = 1),
    ],
  ])("fails a pass whose span is %s, and starts a new one", async (_, lose) => {
    const h = harness();
    h.mempool = { [id(1)]: entry(T0) };
    await h.recorder.pass();
    h.advance(3);
    await h.recorder.pass();
    lose(h);
    h.advance(3);
    await h.recorder.pass();
    expect(h.recorder.spanId).toBeNull();
    expect(h.logs.some((l) => l.includes("dropped, the database lost its last writes"))).toBe(true);
    h.advance(3);
    await h.recorder.pass();
    expect(h.recorder.spanId).not.toBeNull();
    expect(h.store.rows.at(-1)!.map((r) => r.txid)).toEqual([id(1)]);
  });

  it.each(["unlistedError", "heartbeatError"] as const)(
    "leaves one span row however often the connection drops before a pass completes (%s)",
    async (failing) => {
      const h = harness();
      h.mempool = { [id(1)]: entry(T0) };
      h.store[failing] = Object.assign(new Error("terminating connection"), { code: "57P01" });
      for (let i = 0; i < 20; i += 1) {
        await h.recorder.pass();
        expect(h.recorder.spanId).toBeNull();
        h.advance(3);
      }
      expect(h.store.spans).toHaveLength(1);
      h.store[failing] = null;
      await h.recorder.pass();
      expect(h.store.spans).toEqual([
        { id: 1, startedAt: h.nowSec, lastPollAt: h.nowSec, polls: 1, closed: false },
      ]);
    },
  );

  it("opens a new span when the one to reuse was lost too", async () => {
    const h = harness();
    h.store.unlistedError = Object.assign(new Error("terminating connection"), { code: "57P01" });
    await h.recorder.pass();
    h.store.spans = [];
    h.store.unlistedError = null;
    h.advance(3);
    await h.recorder.pass();
    expect(h.recorder.spanId).toBe(2);
    expect(h.store.spans).toEqual([
      { id: 2, startedAt: h.nowSec, lastPollAt: h.nowSec, polls: 1, closed: false },
    ]);
  });

  it("keeps the span through a statement timeout, which loses nothing", () => {
    const timeout = Object.assign(new Error("canceling statement due to statement timeout"), {
      code: "57014",
    });
    expect(isConnectionLoss(timeout)).toBe(false);
    expect(isConnectionLoss(new Error("timeout exceeded when trying to connect"))).toBe(false);
    for (const code of ["57P01", "57P02", "57P03", "08006", "ECONNRESET", "ECONNREFUSED"]) {
      expect(isConnectionLoss(Object.assign(new Error("gone"), { code }))).toBe(true);
    }
  });

  it("ignores a listing key that is not a txid", async () => {
    const h = harness();
    h.mempool = { "not-a-txid": entry(T0), [id(1).toUpperCase()]: entry(T0) };
    await h.recorder.pass();
    expect(h.store.rows[0]!.map((r) => r.txid)).toEqual([id(1)]);
  });
});
