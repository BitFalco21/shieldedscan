import type { Pool } from "pg";

import {
  WALLET_FAULT_KINDS,
  WALLET_STUCK_BLOCKS,
  type WalletFault,
  type WalletFaultKind,
  type WalletNoAnswerReason,
  type WalletServerReport,
  type WalletServerState,
  type WalletServerStatus,
} from "@/domain";
import { DAY_SECONDS } from "@/domain/time";
import { HABITS, type Fault } from "./compare";

/**
 * What the check's tables let us say of each server. The one place that decides it, for the page, the
 * API and Zeno: a fault that no later run has seen again leaves here as `checking`, without its details.
 *
 * A fault in a block is confirmed an hour later, when the newest answer is about other blocks: it is
 * said for a day from then on, whatever that answer is.
 */
const WEEK_SECONDS = 7 * DAY_SECONDS;
const PUBLISHED_FAULTS = 10;

/** What decides a server's state in one run. */
interface StateRow {
  host: string;
  state: "complete" | "behind" | "warning" | "no_answer";
  confirmed_kinds: WalletFaultKind[] | null;
  tip: string | null;
  node_tip: number;
}

interface ResultRow extends StateRow {
  reason: WalletNoAnswerReason | null;
  software: string | null;
  version: string | null;
  first_byte_ms: number | null;
  compared_from: number | null;
  compared_to: number | null;
  faults: Fault[];
  checks: string;
  answered: string;
  complete: string;
  warnings: string;
}

interface RunRow {
  id: string;
  started_at: string;
  finished_at: string;
  from_height: number;
  to_height: number;
  to_hash: string;
  shielded_txs: number;
  discarded: string;
}

/** A warning counts once confirmed. One that waits is not counted; one that did not repeat is no answer. */
const SERVERS = `
  WITH week AS (
    SELECT r.host,
           count(*) FILTER (WHERE r.state <> 'warning' OR r.confirmed_kinds IS NOT NULL) AS checks,
           count(*) FILTER (WHERE r.state IN ('complete', 'behind') OR cardinality(r.confirmed_kinds) > 0) AS answered,
           count(*) FILTER (WHERE r.state = 'complete') AS complete,
           count(*) FILTER (WHERE cardinality(r.confirmed_kinds) > 0) AS warnings
      FROM wallet_check_result r JOIN wallet_check_run w ON w.id = r.run_id
     WHERE w.void_reason IS NULL AND w.started_at > $2
     GROUP BY r.host
  )
  SELECT r.host, r.state, r.reason, r.confirmed_kinds, r.software, r.version, r.tip, r.node_tip,
         r.first_byte_ms, r.compared_from, r.compared_to, r.faults,
         COALESCE(week.checks, 0) AS checks, COALESCE(week.answered, 0) AS answered,
         COALESCE(week.complete, 0) AS complete, COALESCE(week.warnings, 0) AS warnings
    FROM wallet_check_result r LEFT JOIN week USING (host)
   WHERE r.run_id = $1`;

/** The newest run in which each confirmed kind was seen, with its faults. */
const CONFIRMED = `
  SELECT DISTINCT ON (r.host, k) r.host, k AS kind, r.run_id,
         jsonb_path_query_array(r.faults, '$[*] ? (@.kind == $k)', jsonb_build_object('k', k)) AS faults
    FROM wallet_check_result r
    JOIN wallet_check_run w ON w.id = r.run_id
    CROSS JOIN unnest(r.confirmed_kinds) k
   WHERE w.void_reason IS NULL AND w.started_at > $1
   ORDER BY r.host, k, w.started_at DESC`;

const DAY = `
  SELECT w.id, w.started_at, r.host, r.state, r.confirmed_kinds, r.tip, r.node_tip
    FROM wallet_check_run w JOIN wallet_check_result r ON r.run_id = w.id
   WHERE w.void_reason IS NULL AND w.started_at > $1
   ORDER BY w.started_at`;

const known = (kind: string): kind is WalletFaultKind =>
  (WALLET_FAULT_KINDS as readonly string[]).includes(kind);

const published = (f: Fault): WalletFault => ({
  height: f.height,
  kind: f.kind,
  txid: f.txid ?? null,
  field: f.field ?? null,
  expected: f.expected ?? null,
  received: f.received ?? null,
});

const behind = (row: StateRow): number | null =>
  row.tip === null ? null : Math.max(0, row.node_tip - Number(row.tip));

function stateOf(row: StateRow): WalletServerState {
  const blocksBehind = behind(row);
  if (row.state === "warning") {
    if (row.confirmed_kinds === null) return "checking";
    return row.confirmed_kinds.some(known) ? "warning" : "no_answer";
  }
  if (row.state === "behind" && blocksBehind !== null && blocksBehind > WALLET_STUCK_BLOCKS)
    return "stuck";
  return row.state;
}

interface Confirmed {
  kind: WalletFaultKind;
  faults: Fault[];
}

/** Some of every kind, so that one cannot hide another, in the order of the chain. */
function publishedFaults(confirmed: readonly Confirmed[]): WalletFault[] {
  const each = Math.ceil(PUBLISHED_FAULTS / Math.max(1, confirmed.length));
  return confirmed
    .flatMap(({ faults }) => faults.slice(0, each))
    .slice(0, PUBLISHED_FAULTS)
    .sort((a, b) => a.height - b.height)
    .map(published);
}

/**
 * Names we know are written one way; another has to look like a name, since it is a stranger's text.
 * "name/who made it" keeps the name.
 */
const SOFTWARE: Readonly<Record<string, string>> = { "ECC LightWalletD": "lightwalletd" };
const NAME = /^[A-Za-z0-9_+-]{1,24}$/;
const VERSION = /^[A-Za-z0-9._+-]{1,32}$/;
const nameOf = (software: string | null): string | null => {
  const name = software === null ? null : (SOFTWARE[software] ?? software.split("/")[0]!);
  return name !== null && NAME.test(name) ? name : null;
};

function toStatus(
  row: ResultRow,
  confirmed: readonly Confirmed[],
  day: WalletServerStatus["day"],
): WalletServerStatus {
  const now = stateOf(row);
  const state = confirmed.length > 0 ? "warning" : now;
  const told = state === "warning" ? confirmed : [];
  return {
    host: row.host,
    state,
    reason: state === "no_answer" ? (row.reason ?? "unsteady") : null,
    faultKinds: told.map((c) => c.kind),
    faults: publishedFaults(told),
    software: nameOf(row.software),
    version: row.version !== null && VERSION.test(row.version) ? row.version : null,
    tip: row.tip === null ? null : Number(row.tip),
    blocksBehind: behind(row),
    firstByteMs: row.first_byte_ms,
    comparedFrom: row.compared_from,
    comparedTo: row.compared_to,
    week: {
      checks: Number(row.checks),
      answered: Number(row.answered),
      complete: Number(row.complete),
      warnings: Number(row.warnings),
    },
    day,
  };
}

/** By server, what was confirmed in the day up to the newest run. A habit counts only while the newest answer has it. */
async function readConfirmed(pool: Pick<Pool, "query">, since: number, newest: string) {
  const { rows } = await pool.query<Confirmed & { host: string; run_id: string }>(CONFIRMED, [
    since,
  ]);
  const byHost = new Map<string, Confirmed[]>();
  for (const { host, kind, faults, run_id } of rows) {
    if (!known(kind) || (HABITS.includes(kind) && run_id !== newest)) continue;
    byHost.set(host, [...(byHost.get(host) ?? []), { kind, faults }]);
  }
  return byHost;
}

/** Each check of the last day, oldest first, with every server's state in it. */
async function readDay(pool: Pick<Pool, "query">, since: number) {
  const { rows } = await pool.query<StateRow & { id: string; started_at: string }>(DAY, [since]);
  const runs = new Map<string, { at: number; states: Map<string, WalletServerState> }>();
  for (const row of rows) {
    const run = runs.get(row.id) ?? { at: Number(row.started_at), states: new Map() };
    run.states.set(row.host, stateOf(row));
    runs.set(row.id, run);
  }
  return [...runs.values()];
}

export async function readWalletServers(
  pool: Pick<Pool, "query">,
  nowSeconds: number,
): Promise<WalletServerReport> {
  const { rows: runs } = await pool.query<RunRow>(
    `SELECT id, started_at, finished_at, from_height, to_height, to_hash, shielded_txs,
            (SELECT count(*) FROM wallet_check_run v
              WHERE v.void_reason IS NOT NULL AND v.started_at > r.started_at) AS discarded
       FROM wallet_check_run r WHERE void_reason IS NULL ORDER BY started_at DESC LIMIT 1`,
  );
  const run = runs[0];
  if (run === undefined)
    return { run: null, servers: [], dayChecks: [], discardedSince: 0, asOf: nowSeconds };
  const { rows } = await pool.query<ResultRow>(SERVERS, [run.id, nowSeconds - WEEK_SECONDS]);
  // Counted from the newest run: in an old report, its own warnings would otherwise lose their kinds.
  const confirmed = await readConfirmed(pool, Number(run.started_at) - DAY_SECONDS, run.id);
  const day = await readDay(pool, nowSeconds - DAY_SECONDS);
  return {
    run: {
      startedAt: Number(run.started_at),
      finishedAt: Number(run.finished_at),
      fromHeight: run.from_height,
      toHeight: run.to_height,
      toHash: run.to_hash,
      shieldedTxs: run.shielded_txs,
    },
    servers: rows
      .map((row) =>
        toStatus(
          row,
          confirmed.get(row.host) ?? [],
          day.map((check) => check.states.get(row.host) ?? null),
        ),
      )
      .sort((a, b) => (a.host < b.host ? -1 : 1)),
    dayChecks: day.map((check) => check.at),
    discardedSince: Number(run.discarded),
    asOf: nowSeconds,
  };
}
