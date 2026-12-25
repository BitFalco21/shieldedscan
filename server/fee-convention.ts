import type { Pool, PoolClient } from "pg";
import {
  ZIP317_MARGINAL_FEE_ZAT,
  feeConventionBucket,
  firstUnverifiedUpgradeHeight,
  layoutVerifiedAt,
  overwinteredAt,
  transparentResidualBytes,
  zip317FromIndex,
  zip317ConventionalFeeZat,
  zip317LogicalActions,
  type FeeConventionBucket,
  type FeeConventionCounts,
  type FeeConventionPoint,
  type FeeConventionSeries,
  type IndexedTxShape,
  type UpgradeNetwork,
} from "@/domain";
import type { RpcTransaction } from "@/data/chain/rpc-types";
import { zip317TermsOfRpc } from "@/data/chain/zip317-terms";
import { DAY_SECONDS, utcDayFromSeconds } from "@/domain/time";
import { IngestionBehindError, type Pacer } from "./job-pacer";
import { NodeRpcError } from "./node-rpc";
import { rollbackQuietly } from "./pg-pool";
import { chainDayExtent } from "./pool-usage";
import { transparentDaysToCompute } from "./transparent-daily";

/**
 * Where each confirmed non-coinbase transaction's fee sits against ZIP 317's conventional fee,
 * per UTC day (tables in `schema.sql`, `fee_convention_*`). Read by `/v1/analytics/fee-convention`.
 *
 * A day is one range read of `tx` plus one primary-key probe of `tx_transparent_io` per transaction
 * with a transparent side; each transaction's logical actions come from `zip317FromIndex`, or from
 * the node's bytes for the ~1% the index cannot split. Kept by the API primary, so ingestion never
 * pauses: on two connections of its own, behind the host pacer.
 *
 * Three guards keep a wrong count from being published:
 *  - a (day, version) cell in which any transaction fails a consistency predicate, or whose node
 *    bytes disagree with the index, is unmeasured whole;
 *  - a block at or past an upgrade newer than the last one whose layouts were checked against node
 *    bytes (`TX_LAYOUT_VERIFIED_THROUGH`) is unmeasured;
 *  - every pass holds the derived counts against the mempool recorder's, which it took from node
 *    bytes; one mismatch makes the whole day unmeasured, and is logged as an alert.
 */

/** Bumped when a threshold or rule changes: every day under an older version is recomputed. */
export const FEE_CONVENTION_DEFINITION = 1;

/**
 * The history backfill runs only inside this nightly UTC window, every night until it is done,
 * resuming where it stopped. Keeping the newest days current runs at any hour.
 */
export const FEE_CONVENTION_BACKFILL_WINDOW_UTC = { startHour: 21, endHour: 6 } as const;

/**
 * The backfill's kill switch: false stops every history pass; the newest days are still kept.
 * `FEE_CONVENTION_BACKFILL=off` in the environment does the same without a release.
 */
export const FEE_CONVENTION_BACKFILL_ENABLED = true;

/** The newest days recomputed every pass: late blocks and reorgs can still change them. */
const RECENT_DAYS = 3;
/** Node fetches per batch, with the pacer between batches. */
const BYTES_BATCH = 200;
const BYTES_MAX_ATTEMPTS = 5;

export function backfillEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return FEE_CONVENTION_BACKFILL_ENABLED && env.FEE_CONVENTION_BACKFILL !== "off";
}

/** Whether `nowMs` falls inside the nightly window (which wraps midnight). */
export function inBackfillWindow(nowMs: number): boolean {
  const hour = new Date(nowMs).getUTCHours();
  const { startHour, endHour } = FEE_CONVENTION_BACKFILL_WINDOW_UTC;
  return startHour > endHour
    ? hour >= startHour || hour < endHour
    : hour >= startHour && hour < endHour;
}

/**
 * One chain-wide pass at a time beside ingestion. Set while this tracker's backfill runs, and read
 * by the other trackers' gates, in the same process.
 */
let backfillActive = false;
export function feeConventionBackfillActive(): boolean {
  return backfillActive;
}

/** How far behind the tip another pass may be and still count as keeping up, not walking history. */
const OTHER_PASS_BEHIND_BLOCKS = 10_000;

/**
 * The chain-wide pass this tracker's history would run beside, or null when none is: the
 * transparent backfill, the address-count backfill (behind, or holding its log), the exchange
 * reserves' and label flows' first passes (an address not started or far behind), and coin age
 * catching up after its seed. An absent coin-age state is a matrix never seeded, not a pass.
 */
export async function otherChainPassBusy(pool: Pool, nowSec: number): Promise<string | null> {
  const extent = await chainDayExtent(pool, nowSec);
  if (extent === null) return null;
  if ((await transparentDaysToCompute(pool, extent.first, extent.last)).length > RECENT_DAYS) {
    return "the transparent backfill";
  }
  const { rows } = await pool.query<{
    counts: boolean;
    reserves: boolean;
    flows: boolean;
    coin_age: boolean;
  }>(
    `WITH tip AS (SELECT coalesce(max(height), 0) AS h FROM block)
     SELECT coalesce((SELECT applied_height FROM address_tx_count_state), -1)
              < (SELECT h FROM tip) - 1000
            OR EXISTS (SELECT 1 FROM address_tx_count_log_state) AS counts,
            NOT EXISTS (SELECT 1 FROM address_balance_daily_state)
            OR EXISTS (SELECT 1 FROM address_balance_daily_state
                        WHERE through_height < (SELECT h FROM tip) - $1) AS reserves,
            NOT EXISTS (SELECT 1 FROM label_flow_state)
            OR EXISTS (SELECT 1 FROM label_flow_state
                        WHERE through_height < (SELECT h FROM tip) - $1) AS flows,
            EXISTS (SELECT 1 FROM coin_age_state
                     WHERE applied_height < (SELECT h FROM tip) - $1) AS coin_age`,
    [OTHER_PASS_BEHIND_BLOCKS],
  );
  const r = rows[0];
  if (r === undefined) return "an unreadable pass state";
  if (r.counts) return "the address-count backfill";
  if (r.reserves) return "the exchange reserves' first pass";
  if (r.flows) return "the label flows' first pass";
  if (r.coin_age) return "coin age catching up";
  return null;
}

/** Whether no other chain-wide pass over the io table is running. */
export async function otherChainPassesIdle(pool: Pool, nowSec: number): Promise<boolean> {
  return (await otherChainPassBusy(pool, nowSec)) === null;
}

// ------------------------------------------------------------------------------ the day

/**
 * One day's confirmed non-coinbase transactions with everything the derivation reads: bundle
 * counts, transparent counts by the node's script type, the block hash (for the bytes cache), any
 * fetched bytes, and the mempool recorder's own count where it has one. `$1`/`$2` are the day's
 * half-open unix-second edges.
 */
export const FEE_CONVENTION_DAY_SQL = `
  WITH t AS MATERIALIZED (
    SELECT txid, kind, direction, version, size_bytes, fee_zat, block_height,
           coalesce(sprout_joinsplits, 0) AS js, coalesce(sapling_spends, 0) AS ss,
           coalesce(sapling_outputs, 0) AS so, coalesce(orchard_actions, 0) AS oa,
           coalesce(ironwood_actions, 0) AS ia
      FROM tx
     WHERE block_height IS NOT NULL AND kind <> 'coinbase'
       AND timestamp >= $1::bigint AND timestamp < $2::bigint
  ), io AS (
    SELECT i.txid,
           count(*) FILTER (WHERE i.io = 'in')::int AS n_in,
           count(*) FILTER (WHERE i.io = 'out' AND i.script_type = 'pubkeyhash')::int AS p2pkh,
           count(*) FILTER (WHERE i.io = 'out' AND i.script_type = 'scripthash')::int AS p2sh,
           count(*) FILTER (WHERE i.io = 'out' AND i.script_type IS DISTINCT FROM 'pubkeyhash'
                                              AND i.script_type IS DISTINCT FROM 'scripthash')::int
             AS other
      FROM t JOIN tx_transparent_io i ON i.txid = t.txid
     WHERE t.kind <> 'shielded'
     GROUP BY i.txid
  )
  SELECT t.txid, t.kind, t.direction, t.version, t.size_bytes, t.fee_zat::text AS fee_zat,
         t.block_height, t.js, t.ss, t.so, t.oa, t.ia, b.hash AS block_hash,
         coalesce(io.n_in, 0) AS n_in, coalesce(io.p2pkh, 0) AS p2pkh,
         coalesce(io.p2sh, 0) AS p2sh, coalesce(io.other, 0) AS other,
         c.block_hash AS bytes_hash, c.status AS bytes_status,
         c.input_bytes, c.output_bytes, m.logical_actions AS mempool_actions,
         m.size_bytes AS mempool_size
    FROM t
    JOIN block b ON b.height = t.block_height
    LEFT JOIN io ON io.txid = t.txid
    LEFT JOIN fee_convention_tx_bytes c ON c.txid = t.txid
    LEFT JOIN mempool_tx m ON m.txid = t.txid`;

export interface FeeConventionDayRow {
  txid: string;
  kind: "transparent" | "mixed" | "shielded";
  direction: string | null;
  version: number;
  size_bytes: number;
  fee_zat: string | null;
  block_height: number;
  js: number;
  ss: number;
  so: number;
  oa: number;
  ia: number;
  block_hash: string;
  n_in: number;
  p2pkh: number;
  p2sh: number;
  other: number;
  bytes_hash: string | null;
  bytes_status: string | null;
  input_bytes: number | null;
  output_bytes: number | null;
  mempool_actions: number | null;
  mempool_size: number | null;
}

type Segment = { kind: FeeConventionDayRow["kind"]; direction: string };
type Outcome =
  | { measured: true; actions: number }
  | {
      measured: false;
      why: "unmodelled" | "inconsistent" | "pending" | "no-fee";
      /** A `range` transaction without fetched bytes: queued for the node. */
      residual?: number;
    };

/** What a day's rows derive to, before anything is written. Pure, so tests can call it alone. */
export interface FeeConventionDayResult {
  cells: Map<
    string,
    {
      seg: Segment;
      bucket: FeeConventionBucket | "unmeasured";
      txs: number;
      actions: number;
      fee: number;
      convention: number;
    }
  >;
  extremes: Map<string, { seg: Segment; excess: number; txid: string; count: number }>;
  pending: { txid: string; blockHash: string; residual: number }[];
  state: {
    txs: number;
    unmodelled: number;
    inconsistent: number;
    inconsistentVersions: number[];
    pendingBytes: number;
    crossChecked: number;
    crossCheckMismatches: number;
    /** Measured, but with no fee to place: an input this index could not resolve. */
    noFee: number;
  };
  /** Transactions whose count disagrees with the mempool recorder's, for the alert. */
  mismatches: { txid: string; ours: number; recorder: number }[];
}

function shapeOf(r: FeeConventionDayRow, network: UpgradeNetwork): IndexedTxShape {
  return {
    version: r.version,
    overwintered: overwinteredAt(network, r.block_height),
    sizeBytes: r.size_bytes,
    transparentInputs: r.n_in,
    outputsP2pkh: r.p2pkh,
    outputsP2sh: r.p2sh,
    outputsOther: r.other,
    sproutJoinSplits: r.js,
    saplingSpends: r.ss,
    saplingOutputs: r.so,
    orchardActions: r.oa,
    ironwoodActions: r.ia,
  };
}

function segmentOf(r: FeeConventionDayRow): Segment {
  if (r.kind !== "mixed") return { kind: r.kind, direction: "" };
  return { kind: "mixed", direction: r.direction ?? "unrecorded" };
}

function outcomeOf(
  r: FeeConventionDayRow,
  network: UpgradeNetwork,
  nextUpgradeHeight: number | null,
): Outcome {
  if (!layoutVerifiedAt(r.block_height, nextUpgradeHeight)) {
    return { measured: false, why: "unmodelled" };
  }
  const shape = shapeOf(r, network);
  const derived = zip317FromIndex(shape);
  if (derived.kind === "unmeasured") {
    return {
      measured: false,
      why: derived.reason === "inconsistent" ? "inconsistent" : "unmodelled",
    };
  }
  if (derived.kind === "exact") return { measured: true, actions: derived.logicalActions };
  // A range: only the node's bytes, fetched under this block's hash, settle it.
  const fetched =
    r.bytes_hash === r.block_hash &&
    r.bytes_status === "fetched" &&
    r.input_bytes !== null &&
    r.output_bytes !== null;
  if (r.bytes_hash === r.block_hash && r.bytes_status === "disagrees") {
    return { measured: false, why: "inconsistent" };
  }
  if (!fetched) {
    return {
      measured: false,
      why: "pending",
      residual: transparentResidualBytes(shape) ?? undefined,
    };
  }
  const actions = zip317LogicalActions({
    transparentInputBytes: r.input_bytes!,
    transparentOutputBytes: r.output_bytes!,
    sproutJoinSplits: r.js,
    saplingSpends: r.ss,
    saplingOutputs: r.so,
    orchardActions: r.oa,
    ironwoodActions: r.ia,
  });
  if (actions < derived.minActions || actions > derived.maxActions) {
    return { measured: false, why: "inconsistent" };
  }
  return { measured: true, actions };
}

/**
 * Derive a day: every transaction's outcome, then the buckets, with the poisoning rules applied.
 * A cell (day, version) with an inconsistent transaction is unmeasured whole; any mismatch with
 * the mempool recorder makes the whole day unmeasured.
 */
export function deriveFeeConventionDay(
  rows: readonly FeeConventionDayRow[],
  network: UpgradeNetwork,
  nextUpgradeHeight: number | null,
): FeeConventionDayResult {
  const outcomes = rows.map((r) => outcomeOf(r, network, nextUpgradeHeight));
  const poisoned = new Set<number>();
  let unmodelled = 0;
  let inconsistent = 0;
  let pendingBytes = 0;
  const pending: FeeConventionDayResult["pending"] = [];
  const mismatches: FeeConventionDayResult["mismatches"] = [];
  let crossChecked = 0;
  rows.forEach((r, i) => {
    const o = outcomes[i]!;
    if (o.measured) {
      // A v5 txid does not cover the scripts, so the pending copy can differ from the mined one. Only
      // the same size makes the two counts comparable.
      if (r.mempool_actions !== null && r.mempool_size === r.size_bytes) {
        crossChecked += 1;
        if (r.mempool_actions !== o.actions) {
          mismatches.push({ txid: r.txid, ours: o.actions, recorder: r.mempool_actions });
        }
      }
      return;
    }
    if (o.why === "unmodelled") unmodelled += 1;
    if (o.why === "inconsistent") {
      inconsistent += 1;
      poisoned.add(r.version);
    }
    if (o.why === "pending") {
      pendingBytes += 1;
      if (o.residual !== undefined) {
        pending.push({ txid: r.txid, blockHash: r.block_hash, residual: o.residual });
      }
    }
  });
  const wholeDay = mismatches.length > 0;
  let noFee = 0;

  const cells: FeeConventionDayResult["cells"] = new Map();
  const extremes: FeeConventionDayResult["extremes"] = new Map();
  rows.forEach((r, i) => {
    const o = outcomes[i]!;
    const seg = segmentOf(r);
    const fee = r.fee_zat === null ? null : Number(r.fee_zat);
    const bucket =
      !o.measured || wholeDay || poisoned.has(r.version)
        ? null
        : feeConventionBucket(fee, o.actions);
    if (o.measured && !wholeDay && !poisoned.has(r.version) && bucket === null) noFee += 1;
    const name = bucket ?? "unmeasured";
    const key = `${seg.kind}|${seg.direction}|${name}`;
    const cell = cells.get(key) ?? {
      seg,
      bucket: name,
      txs: 0,
      actions: 0,
      fee: 0,
      convention: 0,
    };
    cell.txs += 1;
    if (bucket !== null && o.measured && fee !== null) {
      const convention = zip317ConventionalFeeZat(o.actions, ZIP317_MARGINAL_FEE_ZAT);
      cell.actions += o.actions;
      cell.fee += fee;
      cell.convention += convention;
      if (bucket === "above-5000") {
        const ekey = `${seg.kind}|${seg.direction}`;
        const excess = fee - convention;
        const e = extremes.get(ekey);
        if (e === undefined || excess > e.excess) {
          extremes.set(ekey, { seg, excess, txid: r.txid, count: 1 });
        } else if (excess === e.excess) {
          e.count += 1;
        }
      }
    }
    cells.set(key, cell);
  });

  return {
    cells,
    extremes,
    pending,
    state: {
      txs: rows.length,
      unmodelled,
      inconsistent,
      inconsistentVersions: [...poisoned].sort((a, b) => a - b),
      pendingBytes,
      crossChecked,
      crossCheckMismatches: mismatches.length,
      noFee,
    },
    mismatches,
  };
}

/**
 * (Re)compute one UTC day in one transaction: read under REPEATABLE READ so `tx` and
 * `tx_transparent_io` agree, then replace the day's rows, extremes and state together.
 */
export async function computeFeeConventionDay(
  pool: Pool,
  dayStart: number,
  opts: { network: UpgradeNetwork; nextUpgradeHeight: number | null; nowSec: number },
): Promise<FeeConventionDayResult> {
  const day = utcDayFromSeconds(dayStart);
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    await client.query("SET LOCAL statement_timeout = '180s'");
    await client.query("SET LOCAL TimeZone = 'UTC'");
    const { rows } = await client.query<FeeConventionDayRow>(FEE_CONVENTION_DAY_SQL, [
      dayStart,
      dayStart + DAY_SECONDS,
    ]);
    const result = deriveFeeConventionDay(rows, opts.network, opts.nextUpgradeHeight);
    await writeDay(client, day, result, opts.nowSec);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await rollbackQuietly(client);
    throw error;
  } finally {
    client.release();
  }
}

async function writeDay(
  client: PoolClient,
  day: string,
  r: FeeConventionDayResult,
  nowSec: number,
): Promise<void> {
  await client.query("DELETE FROM fee_convention_daily WHERE day = $1::date", [day]);
  await client.query("DELETE FROM fee_convention_day_extreme WHERE day = $1::date", [day]);
  const cells = [...r.cells.values()];
  if (cells.length > 0) {
    await client.query(
      `INSERT INTO fee_convention_daily
         (day, kind, direction, bucket, txs, logical_actions, fee_zat, convention_zat)
       SELECT $1::date, * FROM unnest($2::text[], $3::text[], $4::text[], $5::int[], $6::bigint[],
                                      $7::bigint[], $8::bigint[])`,
      [
        day,
        cells.map((c) => c.seg.kind),
        cells.map((c) => c.seg.direction),
        cells.map((c) => c.bucket),
        cells.map((c) => c.txs),
        cells.map((c) => String(c.actions)),
        cells.map((c) => String(c.fee)),
        cells.map((c) => String(c.convention)),
      ],
    );
  }
  const extremes = [...r.extremes.values()];
  if (extremes.length > 0) {
    await client.query(
      `INSERT INTO fee_convention_day_extreme (day, kind, direction, max_excess_zat, txid, count)
       SELECT $1::date, * FROM unnest($2::text[], $3::text[], $4::bigint[], $5::text[], $6::int[])`,
      [
        day,
        extremes.map((e) => e.seg.kind),
        extremes.map((e) => e.seg.direction),
        extremes.map((e) => String(e.excess)),
        extremes.map((e) => e.txid),
        extremes.map((e) => e.count),
      ],
    );
  }
  if (r.pending.length > 0) {
    // A row under another block hash is a reorged copy: queue it again under this block.
    await client.query(
      `INSERT INTO fee_convention_tx_bytes (txid, block_hash, day, residual_bytes, status, updated_at)
       SELECT txid, hash, $1::date, residual, 'pending', $5
         FROM unnest($2::text[], $3::text[], $4::int[]) AS p(txid, hash, residual)
       ON CONFLICT (txid) DO UPDATE SET
         block_hash = EXCLUDED.block_hash, day = EXCLUDED.day,
         residual_bytes = EXCLUDED.residual_bytes, input_bytes = NULL, output_bytes = NULL,
         status = 'pending', attempts = 0, updated_at = EXCLUDED.updated_at
       WHERE fee_convention_tx_bytes.block_hash <> EXCLUDED.block_hash`,
      [
        day,
        r.pending.map((p) => p.txid),
        r.pending.map((p) => p.blockHash),
        r.pending.map((p) => p.residual),
        nowSec,
      ],
    );
  }
  const s = r.state;
  await client.query(
    `INSERT INTO fee_convention_day_state
       (day, computed_at, definition_version, txs, unmodelled, inconsistent, inconsistent_versions,
        pending_bytes, cross_checked, cross_check_mismatches, no_fee)
     VALUES ($1::date, $2, $3, $4, $5, $6, $7::int[], $8, $9, $10, $11)
     ON CONFLICT (day) DO UPDATE SET
       computed_at = EXCLUDED.computed_at, definition_version = EXCLUDED.definition_version,
       txs = EXCLUDED.txs, unmodelled = EXCLUDED.unmodelled, inconsistent = EXCLUDED.inconsistent,
       inconsistent_versions = EXCLUDED.inconsistent_versions,
       pending_bytes = EXCLUDED.pending_bytes, cross_checked = EXCLUDED.cross_checked,
       cross_check_mismatches = EXCLUDED.cross_check_mismatches, no_fee = EXCLUDED.no_fee`,
    [
      day,
      nowSec,
      FEE_CONVENTION_DEFINITION,
      s.txs,
      s.unmodelled,
      s.inconsistent,
      s.inconsistentVersions,
      s.pendingBytes,
      s.crossChecked,
      s.crossCheckMismatches,
      s.noFee,
    ],
  );
}

/**
 * The days to compute, split: the newest three (recomputed every pass, at any hour), and every
 * older day never computed, computed under an older definition, or last computed before it ended,
 * newest first (the backfill).
 */
export async function feeConventionDaysToCompute(
  pool: Pool,
  first: number,
  last: number,
): Promise<{ recent: number[]; backlog: number[] }> {
  // Done: computed under this definition, after the day ended.
  const { rows } = await pool.query<{ day: string }>(
    `SELECT EXTRACT(EPOCH FROM day)::bigint::text AS day FROM fee_convention_day_state
      WHERE definition_version = $1 AND computed_at >= EXTRACT(EPOCH FROM day)::bigint + $2`,
    [FEE_CONVENTION_DEFINITION, DAY_SECONDS],
  );
  const done = new Set(rows.map((r) => Number(r.day)));
  const cut = Math.max(first, last - (RECENT_DAYS - 1) * DAY_SECONDS);
  const recent: number[] = [];
  const backlog: number[] = [];
  for (let d = last; d >= first; d -= DAY_SECONDS) {
    if (d >= cut) recent.push(d);
    else if (!done.has(d)) backlog.push(d);
  }
  return { recent, backlog };
}

// ------------------------------------------------------------------------------ node bytes

export interface FeeConventionRpc {
  transaction(txid: string): Promise<RpcTransaction & { blockhash?: string }>;
}

/** A script type the index counts as a fixed template, with the script length it must have. */
const TEMPLATE_SCRIPT_BYTES: Record<string, number> = { pubkeyhash: 25, scripthash: 23 };

/**
 * Whether every output the node labels P2PKH or P2SH has that template's exact script length:
 * the derivation sizes them from the label, so a label on another length would be a wrong count.
 */
export function templateLengthsHold(tx: RpcTransaction): boolean {
  return tx.vout.every((o) => {
    const want = TEMPLATE_SCRIPT_BYTES[o.scriptPubKey.type ?? ""];
    return want === undefined || o.scriptPubKey.hex?.length === want * 2;
  });
}

/**
 * Fetch the node's bytes for up to `limit` pending transactions, newest day first (only days at
 * or after `sinceDay` when given). A body whose total differs from the index's residual, or whose
 * template outputs are not the template length, is `disagrees` (unmeasured, and it poisons its
 * cell). Returns the days whose rows changed, for a recompute.
 */
export async function fetchPendingBytes(
  pool: Pool,
  rpc: FeeConventionRpc,
  opts: { limit: number; sinceDay?: string; nowSec: number; log: (m: string) => void },
): Promise<Set<number>> {
  const { rows } = await pool.query<{
    txid: string;
    block_hash: string;
    day: string;
    residual_bytes: number;
    attempts: number;
  }>(
    `SELECT txid, block_hash, EXTRACT(EPOCH FROM day)::bigint::text AS day, residual_bytes, attempts
       FROM fee_convention_tx_bytes
      WHERE status = 'pending' AND ($2::date IS NULL OR day >= $2::date)
      ORDER BY day DESC LIMIT $1`,
    [opts.limit, opts.sinceDay ?? null],
  );
  const touched = new Set<number>();
  for (const r of rows) {
    let tx: (RpcTransaction & { blockhash?: string }) | null = null;
    try {
      tx = await rpc.transaction(r.txid);
    } catch (error) {
      if (error instanceof NodeRpcError && error.code === -5) {
        // Reorged away: the day's recompute drops it or queues it again.
        await pool.query("DELETE FROM fee_convention_tx_bytes WHERE txid = $1", [r.txid]);
        touched.add(Number(r.day));
        continue;
      }
      const attempts = r.attempts + 1;
      await pool.query(
        `UPDATE fee_convention_tx_bytes SET attempts = $2, updated_at = $3,
                status = CASE WHEN $2 >= $4 THEN 'failed' ELSE 'pending' END
          WHERE txid = $1`,
        [r.txid, attempts, opts.nowSec, BYTES_MAX_ATTEMPTS],
      );
      continue;
    }
    if (tx.blockhash !== undefined && tx.blockhash !== r.block_hash) {
      // The node holds it in another block now: requeue at the day's next recompute.
      await pool.query("DELETE FROM fee_convention_tx_bytes WHERE txid = $1", [r.txid]);
      touched.add(Number(r.day));
      continue;
    }
    const terms = zip317TermsOfRpc(tx);
    const holds =
      terms !== null &&
      templateLengthsHold(tx) &&
      terms.transparentInputBytes + terms.transparentOutputBytes === r.residual_bytes;
    if (!holds) {
      opts.log(
        `fee convention: ALERT node bytes disagree with the index for ${r.txid} ` +
          `(residual ${r.residual_bytes}); its day's version cell is unmeasured`,
      );
    }
    await pool.query(
      `UPDATE fee_convention_tx_bytes
          SET input_bytes = $2, output_bytes = $3, status = $4, updated_at = $5
        WHERE txid = $1`,
      [
        r.txid,
        terms?.transparentInputBytes ?? null,
        terms?.transparentOutputBytes ?? null,
        holds ? "fetched" : "disagrees",
        opts.nowSec,
      ],
    );
    touched.add(Number(r.day));
  }
  return touched;
}

/** How long a `failed` node-bytes row rests before it is tried again from scratch. */
export const FAILED_BYTES_RETRY_SEC = DAY_SECONDS;

/**
 * Put `failed` node-bytes rows untouched for a day back in the queue with fresh attempts, so a node
 * outage leaves its transactions unmeasured for a day, never for good. Returns how many.
 */
export async function retryFailedBytes(pool: Pool, nowSec: number): Promise<number> {
  const { rowCount } = await pool.query(
    `UPDATE fee_convention_tx_bytes SET status = 'pending', attempts = 0, updated_at = $1
      WHERE status = 'failed' AND updated_at <= $1::bigint - $2::bigint`,
    [nowSec, FAILED_BYTES_RETRY_SEC],
  );
  return rowCount ?? 0;
}

// ------------------------------------------------------------------------------ reading

export interface FeeConventionCellRow {
  day: number;
  kind: "transparent" | "mixed" | "shielded";
  direction: string;
  bucket: FeeConventionBucket | "unmeasured";
  txs: number;
  logicalActions: number;
  feeZat: number;
  conventionZat: number;
}

export interface FeeConventionStateRow {
  day: number;
  /** When the day was last computed: before the day's end, it is not yet the whole day. */
  computedAt: number;
  definitionVersion: number;
  txs: number;
  unmodelled: number;
  inconsistent: number;
  pendingBytes: number;
  crossCheckMismatches: number;
  noFee: number;
}

export interface FeeConventionExtremeRow {
  day: number;
  kind: string;
  direction: string;
  maxExcessZat: number;
  txid: string;
  count: number;
}

export interface FeeConventionTables {
  cells: FeeConventionCellRow[];
  states: FeeConventionStateRow[];
  extremes: FeeConventionExtremeRow[];
}

/** The whole table set, small enough for a memo (one row per day, kind and bucket). */
export async function loadFeeConvention(pool: Pool): Promise<FeeConventionTables> {
  const [cells, states, extremes] = await Promise.all([
    pool.query<Record<string, string | number>>(
      `SELECT EXTRACT(EPOCH FROM day)::bigint AS day, kind, direction, bucket, txs,
              logical_actions::text AS actions, fee_zat::text AS fee, convention_zat::text AS conv
         FROM fee_convention_daily ORDER BY day`,
    ),
    pool.query<Record<string, string | number>>(
      `SELECT EXTRACT(EPOCH FROM day)::bigint AS day, computed_at, definition_version, txs,
              unmodelled, inconsistent, pending_bytes, cross_check_mismatches, no_fee
         FROM fee_convention_day_state ORDER BY day`,
    ),
    pool.query<Record<string, string | number>>(
      `SELECT EXTRACT(EPOCH FROM day)::bigint AS day, kind, direction,
              max_excess_zat::text AS excess, txid, count
         FROM fee_convention_day_extreme ORDER BY day`,
    ),
  ]);
  return {
    cells: cells.rows.map((r) => ({
      day: Number(r.day),
      kind: r.kind as FeeConventionCellRow["kind"],
      direction: String(r.direction),
      bucket: r.bucket as FeeConventionCellRow["bucket"],
      txs: Number(r.txs),
      logicalActions: Number(r.actions),
      feeZat: Number(r.fee),
      conventionZat: Number(r.conv),
    })),
    states: states.rows.map((r) => ({
      day: Number(r.day),
      computedAt: Number(r.computed_at),
      definitionVersion: Number(r.definition_version),
      txs: Number(r.txs),
      unmodelled: Number(r.unmodelled),
      inconsistent: Number(r.inconsistent),
      pendingBytes: Number(r.pending_bytes),
      crossCheckMismatches: Number(r.cross_check_mismatches),
      noFee: Number(r.no_fee),
    })),
    extremes: extremes.rows.map((r) => ({
      day: Number(r.day),
      kind: String(r.kind),
      direction: String(r.direction),
      maxExcessZat: Number(r.excess),
      txid: String(r.txid),
      count: Number(r.count),
    })),
  };
}

/**
 * Whether a stored day is the whole day: computed after it ended. A day last computed before its
 * end (the tracker was down, or busy, at midnight) holds only part of it until recomputed.
 */
export function dayComplete(s: Pick<FeeConventionStateRow, "day" | "computedAt">): boolean {
  return s.computedAt >= s.day + DAY_SECONDS;
}

/** Trailing complete days the chart's daily sibling carries, as the other daily series do. */
const SERIES_DAYS = 366;

function emptyCounts(): FeeConventionCounts {
  return { atConvention: 0, belowConvention: 0, aboveConvention: 0, unmeasured: 0 };
}

/**
 * The chart's series from the stored cells: every month, and the trailing complete UTC days. A
 * count adds across days, so a month is the sum of its days. Today is left out of the days because
 * it is still filling; a period with no stored day is absent, never a zero.
 */
export function toFeeConventionSeries(
  tables: FeeConventionTables,
  nowSec: number,
): FeeConventionSeries {
  const today = Math.floor(nowSec / DAY_SECONDS) * DAY_SECONDS;
  const firstDay = today - SERIES_DAYS * DAY_SECONDS;
  const months = new Map<number, FeeConventionPoint>();
  const days = new Map<number, FeeConventionPoint>();
  const add = (into: Map<number, FeeConventionPoint>, ts: number, c: FeeConventionCellRow) => {
    let p = into.get(ts);
    if (p === undefined) {
      p = {
        timestamp: ts,
        transparent: emptyCounts(),
        mixed: emptyCounts(),
        shielded: emptyCounts(),
        daysPending: 0,
      };
      into.set(ts, p);
    }
    const k = p[c.kind];
    if (c.bucket === "unmeasured") k.unmeasured += c.txs;
    else if (c.bucket === "at-5000") k.atConvention += c.txs;
    else if (c.bucket === "above-5000") k.aboveConvention += c.txs;
    else k.belowConvention += c.txs;
  };
  // A past day computed before it ended is a gap until recomputed, not a short count.
  const stale = new Set(
    tables.states.filter((s) => s.day < today && !dayComplete(s)).map((s) => s.day),
  );
  for (const d of stale) {
    // The month still draws its other days, and says how many it leaves out.
    const m = new Date(d * 1000);
    const ts = Date.UTC(m.getUTCFullYear(), m.getUTCMonth(), 1) / 1000;
    const p = months.get(ts) ?? {
      timestamp: ts,
      transparent: emptyCounts(),
      mixed: emptyCounts(),
      shielded: emptyCounts(),
      daysPending: 0,
    };
    p.daysPending = (p.daysPending ?? 0) + 1;
    months.set(ts, p);
  }
  for (const c of tables.cells) {
    if (stale.has(c.day)) continue;
    const d = new Date(c.day * 1000);
    add(months, Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000, c);
    if (c.day >= firstDay && c.day < today) add(days, c.day, c);
  }
  const sorted = (m: Map<number, FeeConventionPoint>) =>
    [...m.values()].sort((a, b) => a.timestamp - b.timestamp);
  return { months: sorted(months), days: sorted(days) };
}

// ------------------------------------------------------------------------------ tracker

export interface FeeConventionTrackerDeps {
  pool: Pool;
  network: UpgradeNetwork;
  rpc: FeeConventionRpc;
  /** The node's listed upgrade activations, to find the first one past the verified layouts. */
  upgrades: () => Promise<Array<{ activationHeight: number }>>;
  pacer: () => Pacer;
  log: (m: string) => void;
  /** The other chain-wide pass running, if any; the history waits while one is. */
  busy?: () => Promise<string | null>;
  backfillEnabled?: boolean;
  now?: () => number;
}

/** How often the newest days are recomputed while the history runs. */
export const KEEP_CURRENT_EVERY_MS = 10 * 60 * 1000;
/** A history day that failed waits this long, doubling per failure up to a day, before a retry. */
const DAY_RETRY_BASE_MS = 60 * 60 * 1000;
const DAY_RETRY_MAX_MS = 24 * 60 * 60 * 1000;

/**
 * Keeps the fee-convention tables current: every ten minutes, the newest three days and their
 * node bytes; inside the nightly window, the history too, newest first, until every day is done.
 * The newest days are recomputed between history days as well, so a night of history never leaves
 * yesterday as it stood at 21:00. A day that fails is logged and retried later with backoff; the
 * pass moves on.
 */
export class FeeConventionTracker {
  #running = false;
  /** History days that failed: how often, and when they may be tried again (ms). */
  readonly #failures = new Map<number, { count: number; retryAtMs: number }>();
  /** The window (its start day) in which "history waits" was last logged: once per window. */
  #waitLogged: string | null = null;
  constructor(private readonly deps: FeeConventionTrackerDeps) {}

  /** Days in their retry backoff, for tests and logs. */
  failedDays(): number[] {
    return [...this.#failures.keys()].sort((a, b) => a - b);
  }

  async refresh(): Promise<{ computed: number; backfilled: number; aborted: boolean }> {
    if (this.#running) return { computed: 0, backfilled: 0, aborted: false };
    this.#running = true;
    const { pool, log } = this.deps;
    const now = this.deps.now ?? Date.now;
    const nowSec = () => Math.floor(now() / 1000);
    try {
      const extent = await chainDayExtent(pool, nowSec());
      if (extent === null) return { computed: 0, backfilled: 0, aborted: false };
      // Fail closed: without the node's upgrade list, a newer upgrade could not be seen.
      const upgrades = await this.deps.upgrades();
      if (upgrades.length === 0) throw new Error("the node listed no network upgrades");
      const nextUpgradeHeight = firstUnverifiedUpgradeHeight(this.deps.network, upgrades);
      const pacer = this.deps.pacer();
      try {
        await pacer.preflight();
      } catch (error) {
        if (error instanceof IngestionBehindError) {
          log(`fee convention: pass skipped, ${error.message}`);
          return { computed: 0, backfilled: 0, aborted: true };
        }
        throw error;
      }

      const retried = await retryFailedBytes(pool, nowSec());
      if (retried > 0) log(`fee convention: retrying ${retried} transaction(s) the node failed`);

      /** One day, caught: a failure is logged and backed off, and the pass goes on. */
      const compute = async (d: number): Promise<boolean> => {
        try {
          const r = await computeFeeConventionDay(pool, d, {
            network: this.deps.network,
            nextUpgradeHeight,
            nowSec: nowSec(),
          });
          this.#failures.delete(d);
          if (r.mismatches.length > 0) {
            const m = r.mismatches[0]!;
            log(
              `fee convention: ALERT ${r.mismatches.length} transaction(s) on ` +
                `${utcDayFromSeconds(d)} disagree with the mempool recorder (e.g. ${m.txid}: ` +
                `${m.ours} against ${m.recorder}); the day is unmeasured`,
            );
          }
          return true;
        } catch (error) {
          const count = (this.#failures.get(d)?.count ?? 0) + 1;
          const wait = Math.min(DAY_RETRY_MAX_MS, DAY_RETRY_BASE_MS * 2 ** (count - 1));
          this.#failures.set(d, { count, retryAtMs: now() + wait });
          log(
            `fee convention: ${utcDayFromSeconds(d)} failed (${String(error)}); ` +
              `retrying in ${Math.round(wait / 60_000)} min`,
          );
          return false;
        }
      };

      const { backlog } = await feeConventionDaysToCompute(pool, extent.first, extent.last);
      /**
       * The newest days, their node bytes, then the days those bytes changed. The newest days are
       * read again each time, so a night-long pass picks up the UTC day that began during it.
       */
      const keepCurrent = async (): Promise<number> => {
        const span = await chainDayExtent(pool, nowSec());
        if (span === null) return 0;
        const { recent } = await feeConventionDaysToCompute(pool, span.first, span.last);
        const recentSince = utcDayFromSeconds(recent.at(-1) ?? span.last);
        let n = 0;
        for (const d of recent) if (await compute(d)) n += 1;
        const touched = await fetchPendingBytes(pool, this.deps.rpc, {
          limit: BYTES_BATCH,
          sinceDay: recentSince,
          nowSec: nowSec(),
          log,
        });
        for (const d of touched) await compute(d);
        return n;
      };
      const computed = await keepCurrent();
      let keptAt = now();

      // The history, inside the nightly window only.
      const enabled = this.deps.backfillEnabled ?? backfillEnabled();
      if (!enabled || !inBackfillWindow(now())) {
        return { computed, backfilled: 0, aborted: false };
      }
      const due = backlog.filter((d) => (this.#failures.get(d)?.retryAtMs ?? 0) <= now());
      const pendingOld = await pool.query<{ n: string }>(
        "SELECT count(*)::text AS n FROM fee_convention_tx_bytes WHERE status = 'pending'",
      );
      if (due.length === 0 && Number(pendingOld.rows[0]?.n ?? 0) === 0) {
        return { computed, backfilled: 0, aborted: false };
      }
      const busy = this.deps.busy ? await this.deps.busy() : null;
      if (busy !== null) {
        // The window opens at 21:00; once per window, so a waiting night is one line.
        const windowDay = utcDayFromSeconds(
          nowSec() - FEE_CONVENTION_BACKFILL_WINDOW_UTC.startHour * 3600,
        );
        if (this.#waitLogged !== windowDay) {
          this.#waitLogged = windowDay;
          log(`fee convention: history waits tonight while ${busy} runs`);
        }
        return { computed, backfilled: 0, aborted: false };
      }
      backfillActive = true;
      try {
        let backfilled = 0;
        const keepUp = async () => {
          if (now() - keptAt < KEEP_CURRENT_EVERY_MS) return;
          await keepCurrent();
          keptAt = now();
        };
        for (const d of due) {
          if (!inBackfillWindow(now())) break;
          await keepUp();
          const started = now();
          if (await compute(d)) backfilled += 1;
          if ((await pacer.afterUnit(now() - started)) === "abort") {
            log(`fee convention: history paused after ${backfilled} days, ingestion is behind`);
            return { computed, backfilled, aborted: true };
          }
        }
        // The history's node bytes, in batches with the pacer between them.
        while (inBackfillWindow(now())) {
          await keepUp();
          const started = now();
          const days = await fetchPendingBytes(pool, this.deps.rpc, {
            limit: BYTES_BATCH,
            nowSec: nowSec(),
            log,
          });
          if (days.size === 0) break;
          for (const d of days) await compute(d);
          if ((await pacer.afterUnit(now() - started)) === "abort") {
            return { computed, backfilled, aborted: true };
          }
        }
        if (backfilled > 0) log(`fee convention: computed ${backfilled} history days`);
        return { computed, backfilled, aborted: false };
      } finally {
        backfillActive = false;
      }
    } finally {
      this.#running = false;
    }
  }

  start(intervalMs = KEEP_CURRENT_EVERY_MS): () => void {
    const run = (): void => {
      void this.refresh().catch((e: unknown) => {
        this.deps.log(`fee convention: pass failed, will retry — ${String(e)}`);
      });
    };
    run();
    const timer = setInterval(run, intervalMs);
    timer.unref();
    return () => clearInterval(timer);
  }
}
