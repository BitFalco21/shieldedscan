import type { Pool } from "pg";
import {
  keyStatusReconciles,
  pqBalanceSteps,
  QUANTUM_CHAIN_PARTS,
  type QuantumChainAnalytics,
  type QuantumChainPart,
  type QuantumKeyShareDay,
  type QuantumKeyStatus,
  type QuantumPostQuantum,
  type QuantumSpendCost,
  type QuantumSpendMedians,
} from "@/domain/quantum-chain";
import { Cached } from "./cached";
import type { Pacer } from "./job-pacer";
import { rollbackQuietly } from "./pg-pool";
import "./pg-types";

/**
 * `/quantum`'s chain sections. Two are computed by the primary's tracker into API-owned tables
 * (`server/schema.sql`), never per request and never by the follower: the transparent pool split
 * by whether its public keys are on chain (one row per UTC day), and the cost of a post-quantum
 * spend. The post-quantum balance is read live from `tx_transparent_io_pq_lock_idx`, a few hundred
 * rows, and held a minute.
 */

type Query = Pick<Pool, "query">;

/**
 * The split, read in one snapshot so the balances, the unattributed total and the height agree.
 *
 * `chain_rich_list_meta.unattributed_zat` is the net of every output with no address: bare keys,
 * multisig, OP_RETURN, and post-quantum outputs, which carry a lock instead of an address. The
 * post-quantum net is therefore read at or below the same height and taken out of it.
 */
const KEY_STATUS_SQL = `
  WITH m AS (SELECT computed_height AS h, unattributed_zat FROM chain_rich_list_meta WHERE id),
  a AS (
    SELECT count(*) FILTER (WHERE received_zat > balance_zat)::int AS spent_n,
           COALESCE(sum(balance_zat) FILTER (WHERE received_zat > balance_zat), 0)::text AS spent_zat,
           count(*) FILTER (WHERE received_zat <= balance_zat)::int AS never_n,
           COALESCE(sum(balance_zat) FILTER (WHERE received_zat <= balance_zat), 0)::text AS never_zat
      FROM chain_address_balance),
  pq AS (
    SELECT pq_lock, sum(CASE WHEN io = 'out' THEN value_zat ELSE -value_zat END) AS bal
      FROM tx_transparent_io
     WHERE pq_lock IS NOT NULL AND block_height <= (SELECT h FROM m)
     GROUP BY pq_lock)
  SELECT m.h AS height, b.timestamp::text AS ts, b.transparent_pool_zat::text AS pool,
         m.unattributed_zat::text AS unattributed, a.spent_n, a.spent_zat, a.never_n, a.never_zat,
         COALESCE((SELECT sum(bal) FROM pq), 0)::text AS pq_zat,
         (SELECT count(*) FROM pq WHERE bal > 0)::int AS pq_n,
         -- A post-quantum row carrying an address would sit in both the address balances and the
         -- post-quantum net, counted twice. Read off the partial pq_lock index: a few hundred rows.
         EXISTS (SELECT 1 FROM tx_transparent_io
                  WHERE pq_lock IS NOT NULL AND address IS NOT NULL) AS pq_with_address
    FROM m JOIN block b ON b.height = m.h CROSS JOIN a`;

interface KeyStatusRow {
  height: number;
  ts: string;
  pool: string | null;
  unattributed: string;
  spent_n: number;
  spent_zat: string;
  never_n: number;
  never_zat: string;
  pq_zat: string;
  pq_n: number;
  pq_with_address: boolean;
}

/** The pure step from the snapshot row to the split, so the arithmetic is tested alone. */
export function keyStatusFromRow(r: KeyStatusRow): QuantumKeyStatus | null {
  if (r.pool === null) return null;
  const pq = Number(r.pq_zat);
  return {
    height: r.height,
    timestamp: Number(r.ts),
    transparentPoolZat: Number(r.pool),
    keyOnChain: { zat: Number(r.spent_zat), addresses: r.spent_n },
    neverSpent: { zat: Number(r.never_zat), addresses: r.never_n },
    otherScripts: { zat: Number(r.unattributed) - pq, addresses: null },
    postQuantum: { zat: pq, addresses: r.pq_n },
  };
}

/**
 * Read the split and store it under its block's UTC day, in one snapshot. Returns what was stored,
 * or null when nothing was: no rich-list height yet, or a read whose parts did not add up to the
 * pool, which is logged rather than stored.
 */
export async function recordKeyStatus(
  pool: Pool,
  nowSec: number,
  log: (m: string) => void = () => undefined,
): Promise<QuantumKeyStatus | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    await client.query("SET LOCAL statement_timeout = '60s'");
    const { rows } = await client.query<KeyStatusRow>(KEY_STATUS_SQL);
    const row = rows[0];
    const refuse = async (why: string) => {
      await client.query("ROLLBACK");
      log(`quantum: ${why}; not stored`);
      return null;
    };
    if (!row) return await refuse("no rich-list height to read the split at");
    if (row.pool === null) return await refuse(`block ${row.height} has no transparent pool`);
    if (row.pq_with_address) {
      return await refuse("a post-quantum row carries an address, so it would be counted twice");
    }
    const status = keyStatusFromRow(row);
    if (status === null || !keyStatusReconciles(status)) {
      return await refuse(`the key split at ${row.height} does not add up to the pool`);
    }
    await client.query(
      `INSERT INTO quantum_key_status_day AS d
         (day, height, block_timestamp, transparent_pool_zat, key_on_chain_zat, key_on_chain_addr,
          never_spent_zat, never_spent_addr, other_scripts_zat, post_quantum_zat, post_quantum_addr,
          computed_at)
       VALUES ((to_timestamp($2) AT TIME ZONE 'UTC')::date, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (day) DO UPDATE SET
         height = EXCLUDED.height, block_timestamp = EXCLUDED.block_timestamp,
         transparent_pool_zat = EXCLUDED.transparent_pool_zat,
         key_on_chain_zat = EXCLUDED.key_on_chain_zat, key_on_chain_addr = EXCLUDED.key_on_chain_addr,
         never_spent_zat = EXCLUDED.never_spent_zat, never_spent_addr = EXCLUDED.never_spent_addr,
         other_scripts_zat = EXCLUDED.other_scripts_zat,
         post_quantum_zat = EXCLUDED.post_quantum_zat, post_quantum_addr = EXCLUDED.post_quantum_addr,
         computed_at = EXCLUDED.computed_at
       WHERE d.height <= EXCLUDED.height`,
      [
        status.height,
        status.timestamp,
        status.transparentPoolZat,
        status.keyOnChain.zat,
        status.keyOnChain.addresses,
        status.neverSpent.zat,
        status.neverSpent.addresses,
        status.otherScripts.zat,
        status.postQuantum.zat,
        status.postQuantum.addresses,
        nowSec,
      ],
    );
    await client.query("COMMIT");
    return status;
  } catch (error) {
    await rollbackQuietly(client);
    throw error;
  } finally {
    client.release();
  }
}

// ------------------------------------------------------------------------------- spend cost

/** The cost window's length once NU8 is older than it. */
export const SPEND_COST_WINDOW_DAYS = 30;

/**
 * Medians over simple transparent spends in heights `$1`..`$2`: non-coinbase, one input, one or two
 * outputs, split by whether the input is post-quantum. Input and output counts are one
 * primary-key range read per transaction of the window. Plus the share of all transactions, and of their bytes,
 * that touched a post-quantum coin.
 */
const SPEND_COST_SQL = `
  WITH win AS MATERIALIZED (
    SELECT txid, size_bytes, fee_zat, is_coinbase, kind FROM tx WHERE block_height BETWEEN $1 AND $2),
  pqtx AS MATERIALIZED (
    SELECT txid, bool_or(io = 'in') AS spends_pq FROM tx_transparent_io
     WHERE pq_lock IS NOT NULL AND block_height BETWEEN $1 AND $2 GROUP BY txid),
  shape AS MATERIALIZED (
    SELECT w.txid, w.size_bytes, w.fee_zat, c.ins, c.outs
      FROM win w
      CROSS JOIN LATERAL (
        SELECT count(*) FILTER (WHERE r.io = 'in') AS ins, count(*) FILTER (WHERE r.io = 'out') AS outs
          FROM tx_transparent_io r WHERE r.txid = w.txid) c
     WHERE NOT w.is_coinbase AND w.kind = 'transparent'),
  simple AS (
    SELECT s.size_bytes, s.fee_zat, COALESCE(p.spends_pq, false) AS pq
      FROM shape s LEFT JOIN pqtx p USING (txid)
     WHERE s.ins = 1 AND s.outs BETWEEN 1 AND 2)
  SELECT (SELECT count(*) FROM win)::int AS all_tx,
         (SELECT COALESCE(sum(size_bytes), 0) FROM win)::text AS all_bytes,
         (SELECT count(*) FROM win JOIN pqtx USING (txid))::int AS pq_tx,
         (SELECT COALESCE(sum(size_bytes), 0) FROM win JOIN pqtx USING (txid))::text AS pq_bytes,
         (SELECT count(*) FROM simple WHERE pq)::int AS pq_n,
         (SELECT percentile_disc(0.5) WITHIN GROUP (ORDER BY size_bytes) FROM simple WHERE pq) AS pq_bytes_med,
         (SELECT percentile_disc(0.5) WITHIN GROUP (ORDER BY fee_zat) FROM simple WHERE pq)::text AS pq_fee_med,
         (SELECT count(*) FROM simple WHERE NOT pq)::int AS legacy_n,
         (SELECT percentile_disc(0.5) WITHIN GROUP (ORDER BY size_bytes) FROM simple WHERE NOT pq) AS legacy_bytes_med,
         (SELECT percentile_disc(0.5) WITHIN GROUP (ORDER BY fee_zat) FROM simple WHERE NOT pq)::text AS legacy_fee_med`;

interface SpendCostRow {
  all_tx: number;
  all_bytes: string;
  pq_tx: number;
  pq_bytes: string;
  pq_n: number;
  pq_bytes_med: number | null;
  pq_fee_med: string | null;
  legacy_n: number;
  legacy_bytes_med: number | null;
  legacy_fee_med: string | null;
}

const medians = (n: number, bytes: number | null, fee: string | null): QuantumSpendMedians => ({
  spends: n,
  medianBytes: bytes,
  medianFeeZat: fee === null ? null : Number(fee),
});

/**
 * The cost window: since NU8 while that is under `SPEND_COST_WINDOW_DAYS`, then the trailing days.
 * Null before NU8 has a block.
 */
export async function spendCostWindow(
  pool: Query,
  nu8Height: number,
  nowSec: number,
): Promise<{ from: number; to: number; window: QuantumSpendCost["window"] } | null> {
  const since = nowSec - SPEND_COST_WINDOW_DAYS * 86_400;
  const { rows } = await pool.query<{
    tip: number | null;
    nu8_ts: string | null;
    first: number | null;
  }>(
    // The fence makes the window an index scan on block_timestamp_idx; a bare min() over a
    // timestamp filter becomes a walk of block_pkey from genesis (see `blockHeightRange`).
    `WITH w AS MATERIALIZED (SELECT height FROM block WHERE timestamp >= $2::bigint)
     SELECT (SELECT max(height) FROM block) AS tip,
            (SELECT timestamp FROM block WHERE height = $1)::text AS nu8_ts,
            (SELECT min(height) FROM w) AS first`,
    [nu8Height, since],
  );
  const r = rows[0];
  if (!r || r.tip === null || r.nu8_ts === null || r.tip < nu8Height) return null;
  if (Number(r.nu8_ts) >= since || r.first === null || r.first <= nu8Height) {
    return { from: nu8Height, to: r.tip, window: "since-nu8" };
  }
  return { from: r.first, to: r.tip, window: "trailing-30-days" };
}

export async function computeSpendCost(
  pool: Query,
  nu8Height: number,
  nowSec: number,
): Promise<QuantumSpendCost | null> {
  const win = await spendCostWindow(pool, nu8Height, nowSec);
  if (win === null) return null;
  const { rows } = await pool.query<SpendCostRow>(SPEND_COST_SQL, [win.from, win.to]);
  const r = rows[0];
  if (!r) return null;
  return {
    fromHeight: win.from,
    toHeight: win.to,
    window: win.window,
    postQuantum: medians(r.pq_n, r.pq_bytes_med, r.pq_fee_med),
    legacy: medians(r.legacy_n, r.legacy_bytes_med, r.legacy_fee_med),
    transactions: r.all_tx,
    postQuantumTransactions: r.pq_tx,
    bytes: Number(r.all_bytes),
    postQuantumBytes: Number(r.pq_bytes),
    computedAt: nowSec,
  };
}

export async function storeSpendCost(pool: Query, cost: QuantumSpendCost): Promise<void> {
  await pool.query(
    `INSERT INTO quantum_spend_cost (id, computed_at, cost) VALUES (true, $1, $2)
     ON CONFLICT (id) DO UPDATE SET computed_at = EXCLUDED.computed_at, cost = EXCLUDED.cost`,
    [cost.computedAt, JSON.stringify(cost)],
  );
}

// ------------------------------------------------------------------------------- post-quantum

/** Post-quantum coins at the index's tip, with the net change per hour since NU8. */
export async function loadPostQuantumSince(
  pool: Query,
  nu8Height: number,
): Promise<QuantumPostQuantum | null> {
  const head = await pool.query<{ tip: number | null; ts: string | null; nu8_ts: string | null }>(
    `SELECT b.height AS tip, b.timestamp::text AS ts,
            (SELECT timestamp FROM block WHERE height = $1)::text AS nu8_ts
       FROM block b ORDER BY b.height DESC LIMIT 1`,
    [nu8Height],
  );
  const h = head.rows[0];
  if (!h || h.tip === null || h.ts === null || h.nu8_ts === null) return null;
  const [totals, hours] = await Promise.all([
    pool.query<{ balance: string; funded: number; spends: number }>(
      `WITH per AS (
         SELECT pq_lock, sum(CASE WHEN io = 'out' THEN value_zat ELSE -value_zat END) AS bal,
                count(*) FILTER (WHERE io = 'in') AS spends
           FROM tx_transparent_io WHERE pq_lock IS NOT NULL AND block_height <= $1 GROUP BY pq_lock)
       SELECT COALESCE(sum(bal), 0)::text AS balance, (count(*) FILTER (WHERE bal > 0))::int AS funded,
              COALESCE(sum(spends), 0)::int AS spends FROM per`,
      [h.tip],
    ),
    pool.query<{ hour: string; delta: string }>(
      `SELECT ((b.timestamp / 3600) * 3600)::text AS hour,
              sum(CASE WHEN r.io = 'out' THEN r.value_zat ELSE -r.value_zat END)::text AS delta
         FROM tx_transparent_io r JOIN block b ON b.height = r.block_height
        WHERE r.pq_lock IS NOT NULL AND r.block_height <= $1
        GROUP BY 1 ORDER BY 1`,
      [h.tip],
    ),
  ]);
  const t = totals.rows[0];
  const nu8Timestamp = Number(h.nu8_ts);
  const timestamp = Number(h.ts);
  const steps = pqBalanceSteps(
    hours.rows.map((r) => ({ hour: Number(r.hour), deltaZat: Number(r.delta) })),
    nu8Timestamp,
    timestamp,
  );
  return {
    height: h.tip,
    timestamp,
    balanceZat: Number(t?.balance ?? 0),
    fundedAddresses: t?.funded ?? 0,
    spends: t?.spends ?? 0,
    nu8Height,
    nu8Timestamp,
    ...steps,
  };
}

// ------------------------------------------------------------------------------- read

export async function loadKeyStatusDays(pool: Query): Promise<QuantumKeyShareDay[]> {
  const { rows } = await pool.query<{
    day: string;
    height: number;
    key: string;
    pool: string;
  }>(
    `SELECT day::text, height, key_on_chain_zat::text AS key, transparent_pool_zat::text AS pool
       FROM quantum_key_status_day ORDER BY day`,
  );
  return rows.map((r) => ({
    day: r.day,
    height: r.height,
    keyOnChainZat: Number(r.key),
    transparentPoolZat: Number(r.pool),
  }));
}

export async function loadLatestKeyStatus(pool: Query): Promise<QuantumKeyStatus | null> {
  const { rows } = await pool.query<{
    height: number;
    ts: string;
    pool: string;
    k: string;
    kn: number;
    n: string;
    nn: number;
    o: string;
    p: string;
    pn: number;
  }>(
    `SELECT height, block_timestamp::text AS ts, transparent_pool_zat::text AS pool,
            key_on_chain_zat::text AS k, key_on_chain_addr AS kn,
            never_spent_zat::text AS n, never_spent_addr AS nn,
            other_scripts_zat::text AS o, post_quantum_zat::text AS p, post_quantum_addr AS pn
       FROM quantum_key_status_day ORDER BY day DESC LIMIT 1`,
  );
  const r = rows[0];
  if (!r) return null;
  return {
    height: r.height,
    timestamp: Number(r.ts),
    transparentPoolZat: Number(r.pool),
    keyOnChain: { zat: Number(r.k), addresses: r.kn },
    neverSpent: { zat: Number(r.n), addresses: r.nn },
    otherScripts: { zat: Number(r.o), addresses: null },
    postQuantum: { zat: Number(r.p), addresses: r.pn },
  };
}

export async function loadSpendCost(pool: Query): Promise<QuantumSpendCost | null> {
  const { rows } = await pool.query<{ cost: QuantumSpendCost }>(
    "SELECT cost FROM quantum_spend_cost WHERE id",
  );
  return rows[0]?.cost ?? null;
}

/**
 * Everything the sections read: three short reads of the tracker's tables and the live
 * post-quantum read. Each part fails alone. A failed part keeps its value from `previous`, the last
 * good read, which still names its own block, and is listed in `kept`; with none, or once
 * `keepable` refuses it, it is null and listed in `failed`, so a failure is never described as
 * "not computed yet" and an old read is never served as a current one. Each failure is logged by
 * part. Only when every
 * read fails does this throw, an outage the route answers as one. Null `nu8Height` (a network
 * without NU8) leaves the post-quantum part null.
 */
export async function loadQuantumChainAnalytics(
  pool: Query,
  nu8Height: number | null,
  previous: QuantumChainAnalytics | null = null,
  log: (m: string) => void = () => undefined,
  keepable: (part: QuantumChainPart) => boolean = () => true,
): Promise<QuantumChainAnalytics> {
  const settled = await Promise.allSettled([
    loadLatestKeyStatus(pool),
    loadKeyStatusDays(pool),
    nu8Height === null ? Promise.resolve(null) : loadPostQuantumSince(pool, nu8Height),
    loadSpendCost(pool),
  ] as const);
  const first = settled[0];
  if (first.status === "rejected" && settled.every((r) => r.status === "rejected")) {
    throw first.reason;
  }
  const out: QuantumChainAnalytics = {
    keyStatus: null,
    keyShareHistory: null,
    postQuantum: null,
    spendCost: null,
    failed: [],
    kept: [],
  };
  QUANTUM_CHAIN_PARTS.forEach((part, i) => {
    const r = settled[i]!;
    if (r.status === "fulfilled") {
      (out as unknown as Record<string, unknown>)[part] = r.value;
      return;
    }
    log(`quantum: the ${part} read failed — ${String(r.reason)}`);
    const kept = keepable(part) ? (previous?.[part] ?? null) : null;
    (out as unknown as Record<string, unknown>)[part] = kept;
    (kept === null ? out.failed! : out.kept!).push(part);
  });
  return out;
}

/**
 * One cache per pool: the read is held a minute and shared by concurrent callers, so a page load
 * never waits on more than one read a minute whatever the traffic. Every figure names its block.
 * The last read is passed to the next, so one part timing out keeps its earlier figure rather than
 * replacing it with "unavailable" for the cache's minute — for at most `KEEP_PART_MS` after that
 * part's last good read, so a part that keeps failing surfaces as a failure, never as an old figure
 * served until the next restart.
 */
const KEEP_PART_MS = 10 * 60_000;

const caches = new WeakMap<
  object,
  {
    cached: Cached<QuantumChainAnalytics>;
    last: QuantumChainAnalytics | null;
    goodAt: Partial<Record<QuantumChainPart, number>>;
  }
>();

export function cachedQuantumChainAnalytics(
  pool: Query,
  nu8Height: number | null,
  log: (m: string) => void = (m) => console.warn(m),
  now: () => number = Date.now,
): Promise<QuantumChainAnalytics> {
  let entry = caches.get(pool);
  if (!entry) {
    entry = {
      cached: new Cached<QuantumChainAnalytics>(60_000, { staleMs: 10 * 60_000 }),
      last: null,
      goodAt: {},
    };
    caches.set(pool, entry);
  }
  const held = entry;
  return held.cached.get(async () => {
    const at = now();
    const read = await loadQuantumChainAnalytics(
      pool,
      nu8Height,
      held.last,
      log,
      (part) => at - (held.goodAt[part] ?? -Infinity) <= KEEP_PART_MS,
    );
    for (const part of QUANTUM_CHAIN_PARTS) {
      const bad = read.failed?.includes(part) || read.kept?.includes(part);
      if (!bad) held.goodAt[part] = at;
    }
    held.last = read;
    return read;
  });
}

// ------------------------------------------------------------------------------- tracker

export interface QuantumTrackerDeps {
  pool: Pool;
  nu8Height: number | null;
  pacer: () => Pacer;
  log: (m: string) => void;
  now?: () => number;
}

/**
 * Hourly on the primary: the key split (one scan of the ~860,000 funded addresses, 0.4 s
 * measured) and the spend cost (one primary-key read per transaction of the window: 3–5 s over a
 * full 30-day window on the production box, against the pool's 60 s bound). The host pacer runs
 * before each and may skip the hour when ingestion is behind. A pass that fails is logged and the
 * stored rows keep their dates, which every surface prints.
 */
export class QuantumTracker {
  #running = false;
  constructor(private readonly deps: QuantumTrackerDeps) {}

  async refresh(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    const now = this.deps.now ?? Date.now;
    const { pool, log } = this.deps;
    try {
      const pacer = this.deps.pacer();
      await pacer.preflight();
      let started = now();
      await recordKeyStatus(pool, Math.floor(now() / 1000), log);
      if ((await pacer.afterUnit(Math.max(1, now() - started))) === "abort") {
        log("quantum: spend cost skipped this hour, ingestion is behind");
        return;
      }
      if (this.deps.nu8Height === null) return;
      started = now();
      const cost = await computeSpendCost(pool, this.deps.nu8Height, Math.floor(now() / 1000));
      if (cost !== null) await storeSpendCost(pool, cost);
      await pacer.afterUnit(Math.max(1, now() - started));
    } finally {
      this.#running = false;
    }
  }

  start(intervalMs = 60 * 60 * 1000): () => void {
    const run = (): void => {
      void this.refresh().catch((e: unknown) => {
        this.deps.log(`quantum: pass failed, will retry — ${String(e)}`);
      });
    };
    run();
    const timer = setInterval(run, intervalMs);
    timer.unref();
    return () => clearInterval(timer);
  }
}
