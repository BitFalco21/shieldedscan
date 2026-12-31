import type { Pool } from "pg";
import { zip317LogicalActions } from "@/domain";
import type { RpcTransaction } from "@/data/chain/rpc-types";
import { zip317TermsOfRpc } from "@/data/chain/zip317-terms";
import { mempoolEntryFacts } from "./mempool-entry";
import { mempoolKindOf, type MempoolKind } from "./mempool-kind";
import {
  heldWithoutSide,
  KEEP_AFTER_GONE_SEC,
  pruneSides,
  storeSides,
  transparentSideOf,
  type TransparentSide,
} from "./mempool-transparent";
import type { RpcMempoolEntry } from "./node-rpc";
import { createPool } from "./pg-pool";

/**
 * The mempool recorder: every transaction our node holds, written once when first listed and once
 * when it leaves, so a later read can state how long transactions waited to be mined, as our node
 * saw it. The tables and the read side's rules are in `schema.sql` (`mempool_tx`).
 *
 * Kept off every request path: the primary runs it, on a pool and node clients of
 * its own. A pass never throws; a failure is logged and the next pass retries.
 *
 * Three independent loops:
 *  - the poll (every 3 s): one verbose `getrawmempool` and one `getblockchaininfo`, then the
 *    inserts, departures, tip and span heartbeat. It never waits on a transaction body.
 *  - the body queue: one `getrawtransaction` per new txid, bounded per run, each call short, to
 *    fill `logical_actions`, `kind` and `mempool_transparent` after the row exists. A slow or failing
 *    node delays only this.
 *  - spans: no successful pass for 10 s closes the span at its last poll, so a hole is a gap and
 *    never reads as "unseen".
 *
 * The pool commits asynchronously, so a Postgres crash loses the newest writes. A lost connection,
 * or a heartbeat that finds its span missing or behind, drops the span and everything believed
 * held: the next pass lists it all again, in a new span that does not vouch for the gap.
 */

/** The poll interval. Waits as short as 6 s were measured, so a 5 s cadence would miss more. */
export const MEMPOOL_POLL_MS = 3_000;

/** No successful pass for this long ends a span. The coverage view in `schema.sql` uses 10 too. */
export const SPAN_GAP_SEC = 10;

/** How many queued txids one body run fetches. A run is skipped while the previous one runs. */
export const ACTIONS_PER_RUN = 8;
export const ACTIONS_RUN_MS = 1_000;
/** Most txids waiting for a body; past it a txid keeps NULL actions, which reads as unknown. */
export const ACTIONS_QUEUE_MAX = 2_000;
/** A body that fails this many times keeps NULL actions (dropped from the node, usually). */
export const ACTIONS_MAX_ATTEMPTS = 3;
/** How far back a boot looks for rows a restart left without actions. */
export const ACTIONS_SWEEP_SEC = 24 * 60 * 60;
/** How often held transactions whose transparent side is missing are queued again, and old ones dropped. */
export const SIDES_EVERY_MS = 15_000;
/** A pass this slow leaves that to the next, or the next poll would be late; but not for ever. */
const SLOW_PASS_MS = 1_000;
const SIDES_AT_LEAST_MS = 10 * 60_000;
/**
 * Rows per upsert statement. A burst of tens of thousands in one statement could outlast the
 * statement bound on every pass; in chunks, each pass keeps what it wrote.
 */
export const UPSERT_CHUNK = 1_000;

/** One verbose mempool entry, as the node returns it. Every field is optional on the wire. */
export type RawMempoolEntry = RpcMempoolEntry;

export interface MempoolRecorderRpc {
  /** Verbose `getrawmempool`. */
  mempool(): Promise<Record<string, RawMempoolEntry>>;
  /** The node's tip. */
  tip(): Promise<{ height: number; hash: string }>;
  /** Verbose `getrawtransaction`, for ZIP 317's terms and the privacy kind. */
  transaction(txid: string): Promise<RpcTransaction>;
}

export type CensoredReason = "no-node-time" | "present-before-watch";

export interface MempoolRow {
  txid: string;
  firstSeen: number | null;
  entryHeight: number | null;
  firstPolledAt: number;
  spanId: number;
  censoredReason: CensoredReason | null;
  sizeBytes: number | null;
  feeZat: number | null;
}

/** What the recorder writes. `PostgresMempoolStore` is the real one; tests pass a fake. */
export interface MempoolRecorderStore {
  /** Close every open span at its last poll, then open a new one; its id. */
  openSpan(startedAt: number): Promise<number>;
  /**
   * Reuse a span that never completed a pass: close every other open span, then restart this one
   * at `startedAt`. Keeps a run of failed passes from leaving a span row each. False when the row
   * is gone, lost with the writes that made it.
   */
  restartSpan(spanId: number, startedAt: number): Promise<boolean>;
  /**
   * Record a completed pass. False when the stored span is missing or holds fewer polls than
   * `storedPolls`, the last heartbeat acknowledged: the database lost writes it had accepted.
   */
  heartbeat(
    spanId: number,
    lastPollAt: number,
    polls: number,
    storedPolls: number,
  ): Promise<boolean>;
  closeSpan(spanId: number): Promise<void>;
  /**
   * Insert first sightings; a txid already stored keeps its earliest first-seen, its first span
   * and its censoring, and counts a return if it had left. The txids whose body is still needed:
   * their actions or their kind are unknown.
   */
  upsert(rows: MempoolRow[]): Promise<string[]>;
  /** `exact` is false when the pass before failed: the txid may have left during that pass. */
  markGone(txids: string[], goneAt: number, tipHeight: number, exact: boolean): Promise<void>;
  /** Every held row not in `listed` left during a gap: gone at `goneAt`, inexact. */
  markUnlistedGone(listed: string[], goneAt: number, tipHeight: number): Promise<void>;
  recordTip(hash: string, height: number, seenAt: number, spanId: number): Promise<void>;
  setActions(rows: { txid: string; actions: number }[]): Promise<void>;
  setKinds(rows: { txid: string; kind: MempoolKind }[]): Promise<void>;
  setSides(rows: { txid: string; side: TransparentSide }[]): Promise<void>;
  /** Held transactions whose transparent side is not stored, at most `limit`. */
  withoutSide(limit: number): Promise<string[]>;
  /** Drop the transparent sides of transactions that left before `goneBefore`. */
  pruneSides(goneBefore: number): Promise<void>;
  /** Drop up to `PRUNE_BATCH` transactions that left before `goneBefore`; how many it dropped. */
  pruneGone(goneBefore: number): Promise<number>;
  /**
   * Rows first polled since `sinceSec` whose actions are unknown, or whose kind is while they are
   * still held; newest first, at most `limit`.
   */
  needingBody(sinceSec: number, limit: number): Promise<string[]>;
}

export interface MempoolRecorderDeps {
  rpc: MempoolRecorderRpc;
  store: MempoolRecorderStore;
  /**
   * How long a transaction that left is kept. Unset: for good, as mainnet's waits are read from them.
   * Testnet sets it: its coins are free, so anybody could fill the table.
   */
  keepGoneSec?: number | undefined;
  log: (message: string) => void;
  /** Milliseconds; injected for tests. */
  now?: () => number;
}

const TXID = /^[0-9a-f]{64}$/;
/** How often one kind of failure is logged while it persists. */
const LOG_EVERY_MS = 60_000;
const PRUNE_EVERY_MS = 60_000;
/** A pass drops at most this many, well inside the pool's statement limit however many there are. */
export const PRUNE_BATCH = 5_000;

/** The row a new listing writes, censored where its first-seen is not a measurement. */
export function rowOf(
  txid: string,
  entry: RawMempoolEntry,
  pollAt: number,
  span: { id: number; startedAt: number },
): MempoolRow {
  const { seenAt: time, entryHeight, sizeBytes, feeZat } = mempoolEntryFacts(entry);
  const censoredReason: CensoredReason | null =
    time === null ? "no-node-time" : time < span.startedAt ? "present-before-watch" : null;
  return {
    txid,
    firstSeen: time,
    entryHeight,
    firstPolledAt: pollAt,
    spanId: span.id,
    censoredReason,
    sizeBytes,
    feeZat,
  };
}

export class MempoolRecorder {
  readonly #rpc: MempoolRecorderRpc;
  readonly #store: MempoolRecorderStore;
  readonly #log: (message: string) => void;
  readonly #now: () => number;

  /** The open span; `openedMs` is the pass that opened it, a reference until its first success. */
  #span: {
    id: number;
    startedAt: number;
    polls: number;
    /** The last heartbeat the store acknowledged. */
    storedPolls: number;
    lastPollAt: number;
    openedMs: number;
  } | null = null;
  /** The database dropped a connection: whatever it last accepted may be gone. */
  #connectionLost = false;
  /** A span that ended without one successful pass: the next open reuses it. */
  #reusableSpan: number | null = null;
  /** Last pass whose reads and writes all succeeded, ms. */
  #lastSuccessMs = 0;
  /** Whether the previous pass succeeded: a departure seen after a failed pass is inexact. */
  #lastPassOk = false;
  /** txids listed and stored in the open span. Bounded by the node's own mempool. */
  readonly #held = new Set<string>();
  #lastTipHash: string | null = null;
  /** txid → failed attempts. Insertion order is the queue. */
  readonly #queue = new Map<string, number>();
  #draining = false;
  #polling = false;
  #dropped = 0;
  readonly #keepGoneSec: number | null;
  #sidesAtMs = 0;
  #prunedAtMs = 0;
  readonly #lastLogged = new Map<string, number>();
  #pollTimer: NodeJS.Timeout | null = null;
  #actionsTimer: NodeJS.Timeout | null = null;

  constructor(deps: MempoolRecorderDeps) {
    this.#keepGoneSec = deps.keepGoneSec ?? null;
    this.#rpc = deps.rpc;
    this.#store = deps.store;
    this.#log = deps.log;
    this.#now = deps.now ?? Date.now;
  }

  start(): void {
    if (this.#pollTimer !== null) return;
    const tick = async () => {
      const startedMs = this.#now();
      await this.pass();
      void this.drainActions();
      const wait = Math.max(0, MEMPOOL_POLL_MS - (this.#now() - startedMs));
      this.#pollTimer = setTimeout(() => void tick(), wait);
      this.#pollTimer.unref?.();
    };
    this.#pollTimer = setTimeout(() => void tick(), 0);
    this.#pollTimer.unref?.();
    this.#actionsTimer = setInterval(() => void this.drainActions(), ACTIONS_RUN_MS);
    this.#actionsTimer.unref?.();
    void this.sweepNeedingBody();
  }

  /**
   * Queue the recent rows a restart left without actions or kind, through the same throttled queue.
   * Bounded by age and by the queue. Never throws: a failure only leaves them unknown.
   */
  async sweepNeedingBody(): Promise<void> {
    try {
      const since = Math.floor(this.#now() / 1000) - ACTIONS_SWEEP_SEC;
      const txids = await this.#store.needingBody(since, ACTIONS_QUEUE_MAX);
      for (const txid of txids) this.#enqueue(txid);
      if (txids.length > 0)
        this.#log(`mempool recorder: ${txids.length} rows queued for their body`);
    } catch (error) {
      this.#warn("db", `body sweep failed: ${message(error)}`);
    }
  }

  stop(): void {
    if (this.#pollTimer !== null) clearTimeout(this.#pollTimer);
    if (this.#actionsTimer !== null) clearInterval(this.#actionsTimer);
    this.#pollTimer = null;
    this.#actionsTimer = null;
  }

  /** Queue length, for tests and logs. */
  get queued(): number {
    return this.#queue.size;
  }

  /** The open span's id, or null between spans. For tests. */
  get spanId(): number | null {
    return this.#span?.id ?? null;
  }

  /** The pool lost a connection outside a query of ours. Applied at the next pass, not mid-pass. */
  connectionLost(): void {
    this.#connectionLost = true;
  }

  /**
   * Forget the open span and what it held, so the next pass lists every transaction again. Its row
   * is closed by the next open, at the last poll that survived, or reused if the store never
   * acknowledged a poll of it: a connection that keeps dropping must not leave a row per pass.
   */
  #dropSpan(reason: string): void {
    this.#connectionLost = false;
    this.#lastTipHash = null;
    if (this.#span === null) return;
    this.#log(`mempool recorder: span ${this.#span.id} dropped, ${reason}`);
    if (this.#span.storedPolls === 0) this.#reusableSpan = this.#span.id;
    this.#span = null;
    this.#held.clear();
  }

  /** One poll. Never throws. */
  async pass(): Promise<void> {
    if (this.#polling) return;
    this.#polling = true;
    const pollMs = this.#now();
    if (this.#connectionLost) this.#dropSpan("the database connection was lost");
    try {
      let listing: Record<string, RawMempoolEntry>;
      let tip: { height: number; hash: string };
      try {
        // The tip second: what the listing lacks because it was mined is then in a block at or below
        // it, which `gone_tip_height` promises its readers.
        listing = await this.#rpc.mempool();
        tip = await this.#rpc.tip();
        // A malformed answer is a failed read, never an empty mempool.
        if (listing === null || typeof listing !== "object" || Array.isArray(listing)) {
          throw new Error("getrawmempool answered something other than an object");
        }
        if (typeof tip?.hash !== "string" || !Number.isInteger(tip.height)) {
          throw new Error("getblockchaininfo answered without a tip");
        }
      } catch (error) {
        this.#lastPassOk = false;
        this.#warn("rpc", `node read failed: ${message(error)}`);
        await this.#closeIfGap(pollMs);
        return;
      }
      try {
        await this.#record(listing, tip, pollMs);
        this.#lastSuccessMs = pollMs;
        this.#lastPassOk = true;
        // A recovery logs the next failure at once; a full queue stays rate-limited.
        this.#lastLogged.delete("rpc");
        this.#lastLogged.delete("db");
        await this.#keepSides(pollMs);
        await this.#forgetGone(pollMs);
      } catch (error) {
        this.#lastPassOk = false;
        this.#warn("db", `write failed: ${message(error)}`);
        if (isConnectionLoss(error)) this.#dropSpan("the database connection was lost");
        else if (error instanceof SpanLostError)
          this.#dropSpan("the database lost its last writes");
        else await this.#closeIfGap(pollMs);
      }
    } finally {
      this.#polling = false;
    }
  }

  /** Whether this pass is a gap: no span, or no success (nor open) for longer than the gap. */
  #isGap(pollMs: number): boolean {
    const span = this.#span;
    if (span === null) return true;
    return pollMs - Math.max(this.#lastSuccessMs, span.openedMs) > SPAN_GAP_SEC * 1000;
  }

  async #closeIfGap(pollMs: number): Promise<void> {
    const span = this.#span;
    if (span === null || !this.#isGap(pollMs)) return;
    this.#span = null;
    this.#held.clear();
    if (span.polls === 0) this.#reusableSpan = span.id;
    try {
      await this.#store.closeSpan(span.id);
      this.#log(`mempool recorder: span ${span.id} closed after a gap`);
    } catch (error) {
      // Left open, it is closed by the next span's open; the coverage view ends a stale open span
      // at its last poll meanwhile.
      this.#warn("db", `span close failed: ${message(error)}`);
    }
  }

  async #record(
    listing: Record<string, RawMempoolEntry>,
    tip: { height: number; hash: string },
    pollMs: number,
  ): Promise<void> {
    const pollAt = Math.floor(pollMs / 1000);
    const listed = new Map<string, RawMempoolEntry>();
    for (const [txid, entry] of Object.entries(listing)) {
      const id = txid.toLowerCase();
      if (TXID.test(id)) listed.set(id, entry ?? {});
    }

    if (this.#isGap(pollMs)) {
      const reuse = this.#span?.polls === 0 ? this.#span.id : this.#reusableSpan;
      const restarted = reuse !== null && (await this.#store.restartSpan(reuse, pollAt));
      const id = restarted ? reuse : await this.#store.openSpan(pollAt);
      this.#reusableSpan = null;
      this.#span = {
        id,
        startedAt: pollAt,
        polls: 0,
        storedPolls: 0,
        lastPollAt: pollAt,
        openedMs: pollMs,
      };
      this.#held.clear();
      // Held rows the node no longer lists left while we were not watching.
      await this.#store.markUnlistedGone([...listed.keys()], pollAt, tip.height);
      this.#log(`mempool recorder: span ${id} opened`);
    } else {
      const gone = [...this.#held].filter((txid) => !listed.has(txid));
      if (gone.length > 0) {
        await this.#store.markGone(gone, pollAt, tip.height, this.#lastPassOk);
        for (const txid of gone) this.#held.delete(txid);
      }
    }
    const span = this.#span!;

    const fresh = [...listed].filter(([txid]) => !this.#held.has(txid));
    for (let i = 0; i < fresh.length; i += UPSERT_CHUNK) {
      const chunk = fresh.slice(i, i + UPSERT_CHUNK);
      const needBody = await this.#store.upsert(
        chunk.map(([txid, entry]) => rowOf(txid, entry, pollAt, span)),
      );
      // Held per chunk: a later chunk failing keeps what this one wrote.
      for (const [txid] of chunk) this.#held.add(txid);
      for (const txid of needBody) this.#enqueue(txid);
    }

    if (tip.hash !== this.#lastTipHash) {
      await this.#store.recordTip(tip.hash, tip.height, pollAt, span.id);
      this.#lastTipHash = tip.hash;
    }

    span.polls += 1;
    span.lastPollAt = pollAt;
    if (!(await this.#store.heartbeat(span.id, pollAt, span.polls, span.storedPolls))) {
      throw new SpanLostError(`span ${span.id} is missing or behind its last heartbeat`);
    }
    span.storedPolls = span.polls;
  }

  /**
   * Inside a pass, never beside it: a transaction that comes back while old rows are dropped would
   * lose its own. A failure costs the pass no arrival.
   */
  async #keepSides(pollMs: number): Promise<void> {
    const sinceLast = pollMs - this.#sidesAtMs;
    if (sinceLast < SIDES_EVERY_MS) return;
    if (this.#now() - pollMs > SLOW_PASS_MS && sinceLast < SIDES_AT_LEAST_MS) return;
    this.#sidesAtMs = pollMs;
    try {
      await this.#store.pruneSides(Math.floor(pollMs / 1000) - KEEP_AFTER_GONE_SEC);
      const room = ACTIONS_QUEUE_MAX - this.#queue.size;
      if (room > 0) for (const txid of await this.#store.withoutSide(room)) this.#enqueue(txid);
    } catch (error) {
      this.#warn("sides", `transparent sides not kept: ${message(error)}`);
    }
  }

  /** Where departed transactions are not kept for good: a batch a minute, or a pass while behind. */
  async #forgetGone(pollMs: number): Promise<void> {
    if (this.#keepGoneSec === null || pollMs - this.#prunedAtMs < PRUNE_EVERY_MS) return;
    this.#prunedAtMs = pollMs;
    try {
      const dropped = await this.#store.pruneGone(Math.floor(pollMs / 1000) - this.#keepGoneSec);
      if (dropped === PRUNE_BATCH) this.#prunedAtMs = 0;
    } catch (error) {
      this.#warn("prune", `departed transactions not pruned: ${message(error)}`);
    }
  }

  #enqueue(txid: string): void {
    if (this.#queue.has(txid)) return;
    if (this.#queue.size >= ACTIONS_QUEUE_MAX) {
      this.#dropped += 1;
      this.#warn("queue", `actions queue full, ${this.#dropped} txids left without actions`);
      return;
    }
    this.#queue.set(txid, 0);
  }

  /** One body run: up to `ACTIONS_PER_RUN` fetches, then a write per column. Never throws. */
  async drainActions(): Promise<void> {
    if (this.#draining || this.#queue.size === 0) return;
    this.#draining = true;
    try {
      const batch = [...this.#queue].slice(0, ACTIONS_PER_RUN);
      for (const [txid] of batch) this.#queue.delete(txid);
      const actions: { txid: string; actions: number }[] = [];
      const kinds: { txid: string; kind: MempoolKind }[] = [];
      const sides: { txid: string; side: TransparentSide }[] = [];
      for (const [txid, attempts] of batch) {
        try {
          const body = await this.#rpc.transaction(txid);
          // Unknowable from the body: the row keeps NULL, and asking again would answer the same.
          const kind = mempoolKindOf(body);
          if (kind !== null) kinds.push({ txid, kind });
          const side = transparentSideOf(body);
          if (side !== null) sides.push({ txid, side });
          const terms = zip317TermsOfRpc(body);
          if (terms !== null) actions.push({ txid, actions: zip317LogicalActions(terms) });
        } catch (error) {
          if (attempts + 1 < ACTIONS_MAX_ATTEMPTS) this.#queue.set(txid, attempts + 1);
          this.#warn("body", `transaction body failed: ${message(error)}`);
        }
      }
      // A statement each, so one that cannot be written never costs the others.
      await this.#write("actions", actions, (rows) => this.#store.setActions(rows));
      await this.#write("kinds", kinds, (rows) => this.#store.setKinds(rows));
      await this.#write("transparent sides", sides, (rows) => this.#store.setSides(rows));
    } finally {
      this.#draining = false;
    }
  }

  /** One column's write; a failure queues its txids for another fetch. Never throws. */
  async #write<T extends { txid: string }>(
    what: string,
    rows: T[],
    write: (rows: T[]) => Promise<void>,
  ): Promise<void> {
    if (rows.length === 0) return;
    try {
      await write(rows);
    } catch (error) {
      this.#warn("db", `${what} write failed: ${message(error)}`);
      if (isConnectionLoss(error)) this.connectionLost();
      // Fetching again cannot help a column or a table that is not there.
      if (isMissingFromSchema(error)) return;
      for (const { txid } of rows) {
        if (this.#queue.size < ACTIONS_QUEUE_MAX) this.#queue.set(txid, ACTIONS_MAX_ATTEMPTS - 1);
      }
    }
  }

  #warn(kind: string, text: string): void {
    const now = this.#now();
    const last = this.#lastLogged.get(kind);
    if (last !== undefined && now - last < LOG_EVERY_MS) return;
    this.#lastLogged.set(kind, now);
    this.#log(`mempool recorder: ${text}`);
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

class SpanLostError extends Error {}

/** SQLSTATEs of a server going away: admin shutdown, crash shutdown, cannot connect now. */
const SHUTDOWN_STATES = new Set(["57P01", "57P02", "57P03"]);
const SOCKET_ERRORS = new Set(["ECONNRESET", "ECONNREFUSED", "EPIPE"]);

/**
 * Whether an error means the server or its connection went away, as opposed to a statement that
 * failed on a live one (a timeout). What this misses, the heartbeat's poll count catches.
 */
export function isConnectionLoss(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code === "string") {
    return code.startsWith("08") || SHUTDOWN_STATES.has(code) || SOCKET_ERRORS.has(code);
  }
  return /connection terminated unexpectedly|connection error and is not queryable/i.test(
    error.message,
  );
}

/** SQLSTATEs undefined_column and undefined_table: this process started before it was added. */
const isMissingFromSchema = (error: unknown): boolean =>
  ["42703", "42P01"].includes(String((error as { code?: unknown }).code));

/**
 * The recorder's own pool. `synchronous_commit=off` is for this pool only: a small write waited on
 * the WAL flush and timed out whenever the disk was busy, and timeouts past the span gap are holes
 * in the record. A Postgres crash then loses under a second of writes, which the recorder notices
 * and lists again (`#dropSpan`), so nothing false is stored.
 */
export function mempoolRecorderPool(databaseUrl: string | undefined): Pool {
  return createPool(databaseUrl, {
    max: 2,
    options: "-c synchronous_commit=off",
    statement_timeout: 2_000,
    // Client-side too: a Postgres that stops answering must fail the query, or the pass awaiting
    // it would hold the poll forever.
    query_timeout: 5_000,
    connectionTimeoutMillis: 2_000,
  });
}

/**
 * Whether row `m` has no kind yet. Read through JSON, so that on a table without the column it is
 * simply unknown: naming the column would fail every insert, and a missed insert is never made up.
 */
const KIND_UNKNOWN = "(to_jsonb(m) ->> 'kind') IS NULL";

/** The store over Postgres. Every statement is one round trip; nothing holds a transaction. */
export class PostgresMempoolStore implements MempoolRecorderStore {
  constructor(private readonly pool: Pool) {}

  async openSpan(startedAt: number): Promise<number> {
    await this.pool.query(
      "UPDATE mempool_watch_span SET closed_at = last_poll_at WHERE closed_at IS NULL",
    );
    const { rows } = await this.pool.query<{ id: number }>(
      `INSERT INTO mempool_watch_span (started_at, last_poll_at, polls)
       VALUES ($1, $1, 0) RETURNING id`,
      [startedAt],
    );
    return rows[0]!.id;
  }

  async restartSpan(spanId: number, startedAt: number): Promise<boolean> {
    await this.pool.query(
      "UPDATE mempool_watch_span SET closed_at = last_poll_at WHERE closed_at IS NULL AND id <> $1",
      [spanId],
    );
    const { rowCount } = await this.pool.query(
      `UPDATE mempool_watch_span SET started_at = $2, last_poll_at = $2, closed_at = NULL, polls = 0
        WHERE id = $1`,
      [spanId, startedAt],
    );
    return rowCount === 1;
  }

  async heartbeat(
    spanId: number,
    lastPollAt: number,
    polls: number,
    storedPolls: number,
  ): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `UPDATE mempool_watch_span SET last_poll_at = $2, polls = $3
        WHERE id = $1 AND polls >= $4`,
      [spanId, lastPollAt, polls, storedPolls],
    );
    return rowCount === 1;
  }

  async closeSpan(spanId: number): Promise<void> {
    await this.pool.query(
      "UPDATE mempool_watch_span SET closed_at = last_poll_at WHERE id = $1 AND closed_at IS NULL",
      [spanId],
    );
  }

  async upsert(rows: MempoolRow[]): Promise<string[]> {
    const { rows: out } = await this.pool.query<{ txid: string; needs_body: boolean }>(
      `INSERT INTO mempool_tx AS m (txid, first_seen, entry_height, first_polled_at, span_id,
                                    censored_reason, size_bytes, fee_zat)
       SELECT * FROM unnest($1::text[], $2::bigint[], $3::int[], $4::bigint[], $5::int[],
                            $6::text[], $7::int[], $8::bigint[])
       ON CONFLICT (txid) DO UPDATE SET
         -- Never later: LEAST skips a NULL, so a time the node gives now does not replace an
         -- earlier one, and a row with none takes it while staying censored.
         first_seen      = LEAST(m.first_seen, EXCLUDED.first_seen),
         entry_height    = LEAST(m.entry_height, EXCLUDED.entry_height),
         first_polled_at = LEAST(m.first_polled_at, EXCLUDED.first_polled_at),
         size_bytes      = COALESCE(m.size_bytes, EXCLUDED.size_bytes),
         fee_zat         = COALESCE(m.fee_zat, EXCLUDED.fee_zat),
         readded         = m.readded + CASE WHEN m.gone_at IS NULL THEN 0 ELSE 1 END,
         gone_at         = NULL,
         gone_tip_height = NULL,
         gone_exact      = NULL
       RETURNING txid, (logical_actions IS NULL OR ${KIND_UNKNOWN}) AS needs_body`,
      [
        rows.map((r) => r.txid),
        rows.map((r) => r.firstSeen),
        rows.map((r) => r.entryHeight),
        rows.map((r) => r.firstPolledAt),
        rows.map((r) => r.spanId),
        rows.map((r) => r.censoredReason),
        rows.map((r) => r.sizeBytes),
        rows.map((r) => r.feeZat),
      ],
    );
    return out.filter((r) => r.needs_body).map((r) => r.txid);
  }

  async markGone(
    txids: string[],
    goneAt: number,
    tipHeight: number,
    exact: boolean,
  ): Promise<void> {
    await this.pool.query(
      `UPDATE mempool_tx SET gone_at = $2, gone_tip_height = $3, gone_exact = $4
        WHERE txid = ANY($1::text[]) AND gone_at IS NULL`,
      [txids, goneAt, tipHeight, exact],
    );
  }

  async markUnlistedGone(listed: string[], goneAt: number, tipHeight: number): Promise<void> {
    await this.pool.query(
      `UPDATE mempool_tx SET gone_at = $2, gone_tip_height = $3, gone_exact = false
        WHERE gone_at IS NULL AND NOT (txid = ANY($1::text[]))`,
      [listed, goneAt, tipHeight],
    );
  }

  async recordTip(hash: string, height: number, seenAt: number, spanId: number): Promise<void> {
    await this.pool.query(
      `INSERT INTO mempool_tip_seen (hash, height, seen_at, span_id) VALUES ($1, $2, $3, $4)
       ON CONFLICT (hash) DO NOTHING`,
      [hash, height, seenAt, spanId],
    );
  }

  async needingBody(sinceSec: number, limit: number): Promise<string[]> {
    // A kind is only read for a transaction still held. Asking for every departed row's would fill
    // the queue, and arrivals past its bound would never get their actions.
    const { rows } = await this.pool.query<{ txid: string }>(
      `SELECT txid FROM mempool_tx m
        WHERE first_polled_at >= $1
          AND (logical_actions IS NULL OR (gone_at IS NULL AND ${KIND_UNKNOWN}))
        ORDER BY first_polled_at DESC LIMIT $2`,
      [sinceSec, limit],
    );
    return rows.map((r) => r.txid);
  }

  async setActions(rows: { txid: string; actions: number }[]): Promise<void> {
    await this.pool.query(
      `UPDATE mempool_tx m SET logical_actions = u.actions
         FROM unnest($1::text[], $2::int[]) AS u(txid, actions)
        WHERE m.txid = u.txid AND m.logical_actions IS NULL`,
      [rows.map((r) => r.txid), rows.map((r) => r.actions)],
    );
  }

  async setKinds(rows: { txid: string; kind: MempoolKind }[]): Promise<void> {
    await this.pool.query(
      `UPDATE mempool_tx m SET kind = u.kind
         FROM unnest($1::text[], $2::text[]) AS u(txid, kind)
        WHERE m.txid = u.txid AND m.kind IS NULL`,
      [rows.map((r) => r.txid), rows.map((r) => r.kind)],
    );
  }

  async setSides(rows: { txid: string; side: TransparentSide }[]): Promise<void> {
    await storeSides(this.pool, rows);
  }

  async withoutSide(limit: number): Promise<string[]> {
    return heldWithoutSide(this.pool, limit);
  }

  async pruneGone(goneBefore: number): Promise<number> {
    // What left by then was listed before it: that walks the index on `first_polled_at`, oldest first.
    const { rowCount } = await this.pool.query(
      // By place, not by txid: a join on the ids scans the whole table once it is large.
      `DELETE FROM mempool_tx WHERE ctid = ANY(ARRAY(
         SELECT ctid FROM mempool_tx WHERE first_polled_at < $1 AND gone_at < $1
          ORDER BY first_polled_at LIMIT ${PRUNE_BATCH})) AND gone_at < $1`,
      [goneBefore],
    );
    return rowCount ?? 0;
  }

  async pruneSides(goneBefore: number): Promise<void> {
    await pruneSides(this.pool, goneBefore);
  }
}
