import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Client, types as pgTypes, type ClientConfig } from "pg";
import { classifyReleaseGroups } from "../netmap/releases";
import {
  addDays,
  BlockChecker,
  byCodePoint,
  checkCapableReleases,
  checkNsm,
  checkPoolUsage,
  Findings,
  checkUnderclaim,
  checkShieldingDaily,
  publishedRelease,
  scanStrings,
  utcDay,
  type BlockRow,
} from "./checks";
import { arrowTable, toParquet, type ColumnSpec, type ColumnValues } from "./parquet";
import type { BoundaryTx } from "./site-boundary";
import { siteSeries } from "./site-series";
import { SiteStream } from "./site-stream";
import { readSiteViews } from "./site-views";
import { compareRows } from "./site-checks";
import {
  BlockExpectations,
  CoinbaseChecker,
  DailyBlocks,
  DailyMining,
  MiningConcentration,
  TxChecker,
  type MinerRow,
  type TxRow,
} from "./derived";
import type { LedgerContext, LedgerOutcome } from "./ledger-release";
import type { AddressesContext, AddressesOutcome } from "./addresses";
import {
  DailyHashrate,
  DailyNsm,
  DailyPoolFlows,
  DailyShieldedCoinbase,
  DailySupply,
  DailyTxVersions,
  type MetricTx,
} from "./metrics";
import {
  BLOCK_COINBASE_COLUMNS,
  BLOCK_COLUMNS,
  BLOCKS_PER_FILE,
  blocksCoinbaseFile,
  blocksFile,
  NU7_CAPABLE_RELEASES,
  HEIGHTS_PER_TX_FILE,
  TRANSACTION_COLUMNS,
  transactionsFile,
  SMALL_TABLES,
  type SmallTable,
} from "./tables";

/**
 * One release, read from one consistent snapshot of the database and checked before a single
 * byte is written anywhere.
 *
 * Two connections: the snapshot (`REPEATABLE READ READ ONLY`), where every table is read as of the
 * same instant, and a probe in autocommit that watches the follower between chunks (inside the
 * snapshot the follower's progress is frozen at its start). If the follower falls behind, the
 * export stops: ingestion always wins.
 */

/** Blocks below the tip that are not yet published: far deeper than any Zcash reorg. */
export const CONFIRMATIONS = 100;
/** Rows per read, and per record batch: the same every run, so row groups never move. */
const CHUNK = 100_000;
/**
 * Heights per transaction read. A file's rows are kept as columns, never as row objects: a busy
 * 100,000 heights holds 1.4 million transactions, too many objects for the memory we run in. Small,
 * too, because a read holds the disk from everything else for as long as it lasts. A file gathers
 * its reads first, so this number never changes a byte of it.
 */
const TX_CHUNK = 2_500;
/** Follower silence that, seen twice in a row, stops the export. */
const MAX_FOLLOWER_LAG_S = 600;
/** Days the daily trackers keep recomputing; a day is final once it is this far behind block N. */
const SETTLING_DAYS = 3;

/**
 * Type parsers for these connections only. The rest of the server reads BIGINT as a JS number
 * (`server/pg-types.ts`, process-wide); here every BIGINT is a BigInt and every DATE its string,
 * whatever any other module registered, so no amount loses precision and no timezone moves a day.
 */
export const exportTypes: NonNullable<ClientConfig["types"]> = {
  getTypeParser: ((oid: number, format?: "text" | "binary") => {
    if (oid === 20) return (v: string) => BigInt(v);
    if (oid === 1082) return (v: string) => v;
    if (oid === 1700) {
      return () => {
        throw new Error("NUMERIC is not exported: read it as BIGINT or a string");
      };
    }
    return pgTypes.getTypeParser(oid, format ?? "text");
  }) as NonNullable<ClientConfig["types"]>["getTypeParser"],
};

/** A file written to the output directory; its bytes stay on disk, never all in memory. */
export interface OutputFile {
  path: string;
  size: number;
  rows: number;
  /** sha256 of the file. */
  sha256: string;
  /** sha256 over the rows themselves, independent of encoding: what history checks compare. */
  contentSha256: string;
}

export interface Release {
  height: number;
  hash: string;
  /** Days up to and including this one are final in the daily tables. */
  finalDay: string;
  files: OutputFile[];
  failures: string[];
  alerts: string[];
  underClaimed: number;
  /** The transparent ledger, when the release was asked for it. */
  ledger: LedgerOutcome | null;
  /** The `addresses` snapshot, when the release was asked for it. */
  addresses: AddressesOutcome | null;
}

export interface ReadOptions {
  connection: ClientConfig;
  /** Where each file is written as soon as it is built. */
  outDir: string;
  /** Seconds since the epoch, for "yesterday" in the node table. */
  now?: () => number;
  log?: (line: string) => void;
  /**
   * Waits this long after each transaction read: as long as the read took, so the export leaves the
   * disk free half of the time and slows down further when the disk is busy. Omitted, it never rests.
   */
  rest?: (ms: number) => Promise<void>;
  /**
   * The transparent ledger (`ledger-release.ts`), read last, on the snapshot connection, each
   * range in its own snapshot below N like the transactions.
   */
  ledger?: (ctx: LedgerContext) => Promise<LedgerOutcome>;
  /** The `addresses` snapshot (`addresses.ts`), read in its own snapshot after the series. */
  addresses?: (ctx: AddressesContext) => Promise<AddressesOutcome>;
}

const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

/** A canonical serialisation of rows: BigInts as decimal strings, so the digest is exact. */
function contentDigest(columns: readonly ColumnSpec[], values: readonly ColumnValues[]): string {
  const h = createHash("sha256");
  h.update(JSON.stringify(columns.map((c) => [c.name, c.type, c.nullable])));
  const rows = values[0]?.length ?? 0;
  for (let i = 0; i < rows; i++) {
    h.update(
      JSON.stringify(
        values.map((col) => {
          const v = col[i];
          return typeof v === "bigint" ? `${v}n` : v;
        }),
      ) + "\n",
    );
  }
  return h.digest("hex");
}

/**
 * Writes one file under `outDir` and returns what the manifest records about it. Shared with the
 * ledger builder, so a cached ledger file is described exactly as a freshly exported one.
 */
export function writeFile(
  outDir: string,
  path: string,
  columns: readonly ColumnSpec[],
  values: ColumnValues[],
  dictionaryColumns: readonly string[] = [],
): OutputFile {
  const bytes = toParquet(arrowTable(columns, values), dictionaryColumns);
  mkdirSync(dirname(join(outDir, path)), { recursive: true });
  writeFileSync(join(outDir, path), bytes);
  return {
    path,
    size: bytes.length,
    rows: values[0]?.length ?? 0,
    sha256: sha256(bytes),
    contentSha256: contentDigest(columns, values),
  };
}

/** Rows as column arrays, in the published column order. */
function toColumns(columns: readonly ColumnSpec[], rows: readonly Record<string, unknown>[]) {
  return columns.map((c) => rows.map((r) => (r[c.name] ?? null) as ColumnValues[number]));
}

export async function readRelease(opts: ReadOptions): Promise<Release> {
  const log = opts.log ?? (() => {});
  const now = opts.now ?? (() => Math.floor(Date.now() / 1000));
  const probe = new Client({ ...opts.connection, types: exportTypes });
  const snap = new Client({ ...opts.connection, types: exportTypes });
  await probe.connect();
  await snap.connect();
  let lagStrikes = 0;
  const watchFollower = async () => {
    const { rows } = await probe.query<{ lag: bigint }>(
      "SELECT $1::bigint - updated_at AS lag FROM opendata.sync_state",
      [now()],
    );
    const lag = rows[0]?.lag ?? BigInt(Number.MAX_SAFE_INTEGER);
    lagStrikes = lag > BigInt(MAX_FOLLOWER_LAG_S) ? lagStrikes + 1 : 0;
    if (lagStrikes >= 2) throw new Error(`the follower has not written for ${lag} s: stopping`);
  };

  try {
    await watchFollower();
    await snap.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const tip = await snap.query<{ tip_height: number }>(
      "SELECT tip_height FROM opendata.sync_state",
    );
    const tipHeight = tip.rows[0]?.tip_height;
    if (tipHeight === undefined) throw new Error("no sync state");
    const height = Number(tipHeight) - CONFIRMATIONS;
    log(`release height ${height} (tip ${tipHeight})`);

    const files: OutputFile[] = [];
    const file = (path: string, columns: readonly ColumnSpec[], values: ColumnValues[]) =>
      writeFile(opts.outDir, path, columns, values);
    const checker = new BlockChecker();
    const expected = new BlockExpectations(height);
    const dailyBlocks = new DailyBlocks();
    const dailyMining = new DailyMining();
    const dailyHashrate = new DailyHashrate();
    const dailySupply = new DailySupply();
    const dailyNsm = new DailyNsm();
    const coinbaseChecker = new CoinbaseChecker();
    const coinbaseFailures: string[] = [];
    const concentration = new MiningConcentration();
    const site = new SiteStream();
    const cols = BLOCK_COLUMNS.map((c) => c.name).join(", ");
    for (let start = 0; start <= height; start += BLOCKS_PER_FILE) {
      const end = Math.min(height, start + BLOCKS_PER_FILE - 1);
      const values: ColumnValues[] = BLOCK_COLUMNS.map(() => []);
      const coinbase: ColumnValues[] = BLOCK_COINBASE_COLUMNS.map(() => []);
      for (let a = start; a <= end; a += CHUNK) {
        const b = Math.min(end, a + CHUNK - 1);
        const { rows } = await snap.query<Record<string, unknown>>(
          `SELECT ${cols} FROM opendata.blocks WHERE height BETWEEN $1 AND $2 ORDER BY height`,
          [a, b],
        );
        // The same rows of `block`, in the same snapshot and order: paired by position, and the
        // checker requires each pair to share its height.
        const miners = await snap.query<MinerRow>(
          `SELECT height, timestamp, miner_address, coinbase_tag FROM opendata.block_miners
            WHERE height BETWEEN $1 AND $2 ORDER BY height`,
          [a, b],
        );
        if (miners.rows.length !== rows.length) {
          coinbaseFailures.push(
            `blocks_coinbase: ${miners.rows.length} rows for ${rows.length} blocks`,
          );
        }
        rows.forEach((r, i) => {
          const row = r as unknown as BlockRow;
          checker.push(row);
          expected.record(row);
          dailyBlocks.push(row);
          dailyHashrate.push(row);
          dailySupply.push(row);
          dailyNsm.push(row);
          site.pushBlock(row);
          BLOCK_COLUMNS.forEach((c, j) => (values[j] as unknown[]).push(r[c.name] ?? null));
          const m = miners.rows[i];
          coinbaseChecker.push(row, m);
          if (m === undefined) return;
          dailyMining.push(m.timestamp, m.coinbase_tag);
          concentration.push(utcDay(row.timestamp), row.miner_kind, m.miner_address);
          (coinbase[0] as unknown[]).push(m.height);
          (coinbase[1] as unknown[]).push(m.miner_address);
          (coinbase[2] as unknown[]).push(m.coinbase_tag);
        });
        await watchFollower();
      }
      files.push(file(blocksFile(start), BLOCK_COLUMNS, values));
      log(`${blocksFile(start)}: ${values[0]!.length} rows`);
      // Both text columns are exempt from the scan by name (`scanStrings`), and held instead to
      // a t-address and to the sanitised form by `coinbaseChecker`.
      BLOCK_COINBASE_COLUMNS.forEach((c, j) => {
        if (c.type !== "utf8") return;
        coinbaseFailures.push(
          ...scanStrings("blocks_coinbase", c.name, coinbase[j] as (string | null)[]),
        );
      });
      files.push(file(blocksCoinbaseFile(start), BLOCK_COINBASE_COLUMNS, coinbase));
    }

    const last = checker.last;
    const failures = [
      ...checker.failures.list(),
      ...coinbaseChecker.failures.list(),
      ...coinbaseFailures,
    ];
    if (last === null || last.height !== height) {
      failures.push(`blocks end at ${last?.height ?? "nothing"}, expected ${height}`);
    }
    const hash = last?.hash ?? "";
    // Final once three days behind block N's own day: every block of such a day is at or below N,
    // and the trackers have stopped recomputing it.
    const finalDay = addDays(
      new Date(Number(last?.timestamp ?? 0n) * 1000).toISOString().slice(0, 10),
      -SETTLING_DAYS,
    );
    const yesterday = addDays(new Date(now() * 1000).toISOString().slice(0, 10), -1);

    const small = async (table: SmallTable, sql: string, params: unknown[]) => {
      const columns = SMALL_TABLES[table];
      const { rows } = await snap.query<Record<string, unknown>>(sql, params);
      return { columns, rows };
    };

    const poolUsage = await small(
      "pool_usage_daily",
      `SELECT ${SMALL_TABLES.pool_usage_daily.map((c) => c.name).join(", ")} FROM opendata.pool_usage_daily
        WHERE day <= $1 AND close_height <= $2 ORDER BY day, pool COLLATE "C"`,
      [finalDay, height],
    );
    const shielding = await small(
      "shielding_daily",
      `SELECT ${SMALL_TABLES.shielding_daily.map((c) => c.name).join(", ")} FROM opendata.shielding_daily
        WHERE day <= $1 ORDER BY day`,
      [finalDay],
    );
    const transparent = await small(
      "transparent_daily",
      `SELECT ${SMALL_TABLES.transparent_daily.map((c) => c.name).join(", ")} FROM opendata.transparent_daily
        WHERE day <= $1 ORDER BY day`,
      [finalDay],
    );
    const coinAge = await readCoinAge(snap, finalDay, failures);
    const monthly = await small(
      "transparent_monthly",
      `SELECT ${SMALL_TABLES.transparent_monthly.map((c) => c.name).join(", ")} FROM opendata.transparent_monthly
        WHERE complete AND (month + interval '1 month' - interval '1 day')::date <= $1 ORDER BY month`,
      [finalDay],
    );
    const reorgs = await small(
      "reorgs",
      // `height` is BIGINT in the source and int32 in the file; cast here, never in JS.
      `SELECT height::integer AS height, depth, orphaned_hash, replaced_by FROM opendata.reorgs
        WHERE height + depth <= $1 ORDER BY height, orphaned_hash COLLATE "C"`,
      [height],
    );
    const rawNodes = await snap.query<{
      day: string;
      user_agent: string;
      protocol_version: number;
      nodes: number;
      behind_tip: number;
      tip_unknown: number;
    }>(
      `SELECT day, user_agent, protocol_version, nodes, behind_tip, tip_unknown
         FROM opendata.node_releases_daily WHERE day <= $1 ORDER BY day`,
      [yesterday],
    );
    // Every block only: `grp = 'all'`. Days with no stamped block are not part of the record.
    const arrival = await small(
      "block_arrival_daily",
      `SELECT day, blocks, measured, late, p50_seconds, p90_seconds
         FROM opendata.block_arrival_daily
        WHERE grp = 'all' AND day <= $1 AND measured + late > 0 ORDER BY day`,
      [finalDay],
    );
    const fees = await small(
      "fees_daily",
      `SELECT ${SMALL_TABLES.fees_daily.map((c) => c.name).join(", ")} FROM opendata.fees_daily
        WHERE day <= $1 ORDER BY day, kind COLLATE "C"`,
      [finalDay],
    );
    await snap.query("COMMIT");

    // Node rows: classified by the site's own function, then reduced to what may be published.
    const byDay = new Map<string, typeof rawNodes.rows>();
    for (const r of rawNodes.rows) byDay.set(r.day, [...(byDay.get(r.day) ?? []), r]);
    const nodeRows: Record<string, unknown>[] = [];
    for (const [day, rows] of byDay) {
      const merged = new Map<
        string,
        Record<string, unknown> & { nodes: number; behind_tip: number; tip_unknown: number }
      >();
      const groups = classifyReleaseGroups(
        rows.map((r) => ({
          userAgent: r.user_agent,
          protocolVersion: r.protocol_version,
          nodes: r.nodes,
          behindTip: r.behind_tip,
          tipUnknown: r.tip_unknown,
        })),
      );
      for (const g of groups) {
        const { client, version } = publishedRelease(g.client, g.version);
        const key = JSON.stringify([client, version, g.protocolVersion]);
        const m = merged.get(key) ?? {
          day,
          client,
          version,
          protocol_version: g.protocolVersion,
          nodes: 0,
          behind_tip: 0,
          tip_unknown: 0,
        };
        m.nodes += g.nodes;
        m.behind_tip += g.behindTip;
        m.tip_unknown += g.tipUnknown;
        merged.set(key, m);
      }
      nodeRows.push(
        ...[...merged.values()].sort(
          (a, b) =>
            byCodePoint(String(a.client), String(b.client)) ||
            byCodePoint(String(a.version ?? ""), String(b.version ?? "")) ||
            Number(a.protocol_version ?? -1) - Number(b.protocol_version ?? -1),
        ),
      );
    }

    const pu = checkPoolUsage(poolUsage.rows as never);
    const sd = checkShieldingDaily(shielding.rows as never, checker.mixedPerDay);
    failures.push(...pu.failures, ...sd.failures);

    const writeTables = (
      list: [SmallTable, readonly ColumnSpec[], readonly Record<string, unknown>[]][],
    ) => {
      for (const [name, columns, rows] of list) {
        const values = toColumns(columns, rows);
        columns.forEach((c, i) => {
          if (c.type === "utf8" && !/hash$/.test(c.name)) {
            failures.push(...scanStrings(name, c.name, values[i] as (string | null)[]));
          }
        });
        if (name === "reorgs") {
          for (const col of ["orphaned_hash", "replaced_by"]) {
            const i = columns.findIndex((c) => c.name === col);
            if ((values[i] as string[]).some((v) => !/^[0-9a-f]{64}$/.test(v))) {
              failures.push(`reorgs.${col}: a value is not a block hash`);
            }
          }
        }
        files.push(file(`${name}.parquet`, columns, values));
      }
    };

    // Supply can never exceed what the schedule allowed: a negative difference is a wrong pool.
    const supplyRows = dailySupply.rows(finalDay);
    for (const r of supplyRows) {
      const unclaimed = r.unclaimed_zat as bigint | null;
      if (unclaimed !== null && unclaimed < 0n) {
        failures.push(`supply above the protocol schedule on ${String(r.day)}`);
      }
    }
    // Empty before NU7, which is not a failure: the card says so.
    const nsmRows = dailyNsm.rows(finalDay);
    const nsm = checkNsm(nsmRows, supplyRows, {
      nsm: dailyNsm.total,
      supply: dailySupply.nsmTotalAtRelease,
    });
    failures.push(...nsm.failures, ...checkCapableReleases(NU7_CAPABLE_RELEASES).failures);

    const tables: [SmallTable, readonly ColumnSpec[], readonly Record<string, unknown>[]][] = [
      ["pool_usage_daily", poolUsage.columns, poolUsage.rows],
      ["shielding_daily", shielding.columns, shielding.rows],
      ["transparent_daily", transparent.columns, transparent.rows],
      ["transparent_monthly", monthly.columns, monthly.rows],
      ["node_releases_daily", SMALL_TABLES.node_releases_daily, nodeRows],
      ["reorgs", reorgs.columns, reorgs.rows],
      ["blocks_daily", SMALL_TABLES.blocks_daily, dailyBlocks.rows(finalDay)],
      ["fees_daily", fees.columns, fees.rows],
      ["mining_daily", SMALL_TABLES.mining_daily, dailyMining.rows(finalDay)],
      ["hashrate_daily", SMALL_TABLES.hashrate_daily, dailyHashrate.rows(finalDay)],
      ["supply_daily", SMALL_TABLES.supply_daily, supplyRows],
      ["nsm_daily", SMALL_TABLES.nsm_daily, nsmRows],
      ["block_arrival_daily", arrival.columns, arrival.rows],
      ["nu7_capable_releases", SMALL_TABLES.nu7_capable_releases, NU7_CAPABLE_RELEASES],
    ];
    if (coinAge !== null) tables.push(["coin_age_matrix", SMALL_TABLES.coin_age_matrix, coinAge]);
    writeTables(tables);

    // Transactions in their own snapshot at the same height, so neither transaction runs long.
    // Every published height is final, so both snapshots see the same rows below N.
    const txChecker = new TxChecker(expected);
    const dailyVersions = new DailyTxVersions();
    const dailyPoolFlows = new DailyPoolFlows();
    const dailyCoinbase = new DailyShieldedCoinbase();
    const txCols = TRANSACTION_COLUMNS.map((c) => c.name).join(", ");
    await snap.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    let readMs = 0;
    for (let start = 0; start <= height; start += HEIGHTS_PER_TX_FILE) {
      const end = Math.min(height, start + HEIGHTS_PER_TX_FILE - 1);
      const values: ColumnValues[] = TRANSACTION_COLUMNS.map(() => []);
      for (let a = start; a <= end; a += TX_CHUNK) {
        const readFrom = performance.now();
        const { rows } = await snap.query<Record<string, unknown>>(
          `SELECT ${txCols} FROM opendata.transactions WHERE block_height BETWEEN $1 AND $2
            ORDER BY block_height, txid COLLATE "C"`,
          [a, Math.min(end, a + TX_CHUNK - 1)],
        );
        const took = performance.now() - readFrom;
        for (const r of rows) {
          txChecker.push(r as unknown as TxRow);
          dailyVersions.push(r as unknown as MetricTx);
          dailyPoolFlows.push(r as unknown as MetricTx);
          dailyCoinbase.push(r as unknown as MetricTx);
          site.pushTx(r as unknown as BoundaryTx);
          TRANSACTION_COLUMNS.forEach((c, i) => (values[i] as unknown[]).push(r[c.name] ?? null));
        }
        readMs += took;
        await opts.rest?.(took);
      }
      const written = file(transactionsFile(start), TRANSACTION_COLUMNS, values);
      files.push(written);
      if (start % 500_000 === 0) log(`${written.path}: ${written.rows} rows`);
      await watchFollower();
    }
    await snap.query("COMMIT");
    log(
      `transactions: ${Math.round(readMs / 1000)} s of reads${opts.rest ? ", as much rest" : ""}`,
    );
    txChecker.finish();
    failures.push(...txChecker.failures.list());
    writeTables([
      ["tx_versions_daily", SMALL_TABLES.tx_versions_daily, dailyVersions.rows(finalDay)],
      ["pool_flows_daily", SMALL_TABLES.pool_flows_daily, dailyPoolFlows.rows(finalDay)],
      [
        "coinbase_shielded_daily",
        SMALL_TABLES.coinbase_shielded_daily,
        dailyCoinbase.rows(finalDay),
      ],
    ]);

    // The site's precomputed series: views read in their own short snapshot, and every table
    // held to the stream above; a disagreement or a stale view fails the release.
    await snap.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const siteViews = await readSiteViews(snap);
    await snap.query("COMMIT");
    const series = siteSeries(siteViews.views, {
      finalDay,
      stream: site,
      blocksDaily: dailyBlocks.rows(finalDay),
      poolFlows: dailyPoolFlows.rows(finalDay),
      supply: supplyRows,
    });
    failures.push(...siteViews.failures, ...series.failures);
    for (const [name, rows] of series.tables) {
      const columns = SMALL_TABLES[name];
      files.push(file(`${name}.parquet`, columns, toColumns(columns, rows)));
    }

    // Concentration from the stream, held to the same windows built from the site's payout rows:
    // the payouts are checked per day in total, this checks them per address as well.
    const concentrationRows = concentration.rows(finalDay);
    const fromPayouts = new MiningConcentration();
    for (const p of series.tables.find(([name]) => name === "mining_payouts_daily")?.[1] ?? []) {
      fromPayouts.push(
        String(p.day),
        String(p.kind),
        (p.address as string | null) ?? null,
        p.blocks as number,
      );
    }
    const concentrationFindings = new Findings();
    compareRows(
      concentrationFindings,
      {
        name: "mining_concentration_daily",
        against: "mining_payouts_daily",
        key: ["day"],
        columns: SMALL_TABLES.mining_concentration_daily.map((c) => c.name).slice(1),
        floats: ["top1_share", "top3_share", "top5_share"],
      },
      concentrationRows,
      fromPayouts.rows(finalDay),
    );
    failures.push(...concentrationFindings.list());
    writeTables([
      ["mining_concentration_daily", SMALL_TABLES.mining_concentration_daily, concentrationRows],
    ]);

    const alerts = checker.alerts.list();
    let addresses: AddressesOutcome | null = null;
    if (opts.addresses) {
      addresses = await opts.addresses({ client: snap, height, hash, afterChunk: watchFollower });
      failures.push(...addresses.failures);
      if (addresses.file) files.push(addresses.file);
    }

    let ledger: LedgerOutcome | null = null;
    if (opts.ledger) {
      ledger = await opts.ledger({
        client: snap,
        height,
        afterChunk: async () => {
          await watchFollower();
          return "continue";
        },
      });
      if (ledger.status === "published") {
        files.push(...ledger.files);
        const cross = checkUnderclaim(
          ledger.underclaimZat,
          dailySupply.atRelease,
          ledger.skippedBlocks,
        );
        failures.push(...ledger.failures, ...cross.failures);
        alerts.push(...cross.alerts);
      }
    }

    return {
      height,
      hash,
      finalDay,
      files,
      failures,
      alerts,
      underClaimed: checker.underClaimed,
      ledger,
      addresses,
    };
  } catch (e) {
    await snap.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await snap.end().catch(() => {});
    await probe.end().catch(() => {});
  }
}

/**
 * The coin-age matrix cut at the release's final day: rows created after it dropped, spends after
 * it folded back into unspent. Held to the chain before it is written: the unspent value must equal
 * the transparent pool at the final day's closing block. Null (no file) before the matrix is
 * seeded; a failure when it is seeded and has not passed that day.
 */
export async function readCoinAge(
  snap: Pick<Client, "query">,
  finalDay: string,
  failures: string[],
): Promise<Record<string, unknown>[] | null> {
  const close = await snap.query<{ last_height: number | null; covered: boolean; seeded: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM opendata.coin_age_day) AS seeded,
            (SELECT last_height FROM opendata.coin_age_day WHERE day <= $1 ORDER BY day DESC LIMIT 1) AS last_height,
            EXISTS (SELECT 1 FROM opendata.coin_age_day WHERE day > $1) AS covered`,
    [finalDay],
  );
  const c = close.rows[0];
  if (!c?.seeded) return null;
  if (c.last_height === null || !c.covered) {
    failures.push(`coin age does not cover ${finalDay} yet`);
    return [];
  }
  const { rows } = await snap.query<Record<string, unknown>>(
    `SELECT creation_day, CASE WHEN spend_day <= $1 THEN spend_day END AS spend_day,
            sum(value_zat)::bigint AS value_zat, sum(outputs)::bigint AS outputs
       FROM opendata.coin_age_matrix WHERE creation_day <= $1
      GROUP BY 1, 2 HAVING sum(outputs) <> 0
      ORDER BY 1, 2 NULLS FIRST`,
    [finalDay],
  );
  const pool = await snap.query<{ transparent_pool_zat: bigint | null }>(
    "SELECT transparent_pool_zat FROM opendata.blocks WHERE height = $1",
    [c.last_height],
  );
  const unspent = rows.reduce(
    (s, r) => (r.spend_day === null ? s + BigInt(r.value_zat as bigint) : s),
    0n,
  );
  const expected = pool.rows[0]?.transparent_pool_zat ?? null;
  if (expected === null || BigInt(expected) !== unspent) {
    failures.push(
      `coin age unspent ${unspent} zat differs from the transparent pool ${String(expected)} at block ${c.last_height}`,
    );
  }
  return rows;
}
