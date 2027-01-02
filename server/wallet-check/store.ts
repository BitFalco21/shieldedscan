import type { Pool } from "pg";

import { DAY_SECONDS } from "@/domain/time";
import { rollbackQuietly } from "../pg-pool";
import { HABITS, type Fault, type FaultKind } from "./compare";
import type { RunRecord, RunStore, ServerResult, Unconfirmed } from "./run";

/** The two tables of `schema-wallet-check.sql`, which this process may write and not create. */
const KEPT_FAULTS = 50;
/** A warning nobody could confirm in this time is left as it is: the next ones have their own rows. */
const CONFIRM_WITHIN_SECONDS = DAY_SECONDS;

const kindsOf = (faults: readonly Fault[]): FaultKind[] => [...new Set(faults.map((f) => f.kind))];

/**
 * The faults that are kept: some of every kind, so that hundreds of one do not hide another.
 */
export function keptFaults(faults: readonly Fault[]): Fault[] {
  const byKind = kindsOf(faults).map((kind) => faults.filter((f) => f.kind === kind));
  const out: Fault[] = [];
  for (let i = 0; out.length < KEPT_FAULTS && byKind.some((list) => i < list.length); i++)
    for (const list of byKind) if (i < list.length && out.length < KEPT_FAULTS) out.push(list[i]!);
  return out.sort((a, b) => a.height - b.height);
}

export class WalletCheckStore implements RunStore {
  constructor(
    private readonly pool: Pool,
    private readonly nowSeconds: () => number = () => Math.floor(Date.now() / 1000),
  ) {}

  async lastCheckedHeights(): Promise<ReadonlyMap<string, number>> {
    const { rows } = await this.pool.query<{ host: string; height: number }>(
      "SELECT host, max(compared_to) AS height FROM wallet_check_result WHERE compared_to IS NOT NULL GROUP BY host",
    );
    return new Map(rows.map((r) => [r.host, r.height]));
  }

  /** When the newest run began, void or not. */
  async lastStartedAt(): Promise<number | null> {
    const { rows } = await this.pool.query<{ at: string | null }>(
      "SELECT max(started_at) AS at FROM wallet_check_run",
    );
    const at = rows[0]?.at ?? null;
    return at === null ? null : Number(at);
  }

  async unconfirmed(): Promise<Unconfirmed[]> {
    const { rows } = await this.pool.query<{ run_id: string; host: string; faults: Fault[] }>(
      `SELECT r.run_id, r.host, r.faults
         FROM wallet_check_result r JOIN wallet_check_run w ON w.id = r.run_id
        WHERE r.state = 'warning' AND r.confirmed_kinds IS NULL AND w.started_at > $1
        ORDER BY r.run_id, r.host`,
      [this.nowSeconds() - CONFIRM_WITHIN_SECONDS],
    );
    return rows.map((r) => ({ runId: r.run_id, host: r.host, faults: r.faults }));
  }

  async settle({ runId, host }: Unconfirmed, kinds: FaultKind[]): Promise<void> {
    await this.pool.query(
      "UPDATE wallet_check_result SET confirmed_kinds = $3 WHERE run_id = $1 AND host = $2",
      [runId, host, kinds],
    );
  }

  async save(run: RunRecord): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO wallet_check_run (started_at, finished_at, from_height, to_height, to_hash, shielded_txs, void_reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [run.startedAt, run.finishedAt, run.from, run.to, run.toHash, run.shieldedTxs, run.void],
      );
      for (const result of run.results)
        await client.query(INSERT_RESULT, values(rows[0]!.id, result, run));
      await client.query("COMMIT");
    } catch (error) {
      await rollbackQuietly(client);
      throw error;
    } finally {
      client.release();
    }
  }
}

/** Habits that were all confirmed for this server within a day need no second confirmation. */
const INSERT_RESULT = `
  INSERT INTO wallet_check_result
    (run_id, host, state, reason, confirmed_kinds, tries, software, version, tip, first_byte_ms,
     fault_count, faults, unknown_fields, compared_from, compared_to, node_tip)
  SELECT $1, $2, $3, $4,
         CASE WHEN $3 = 'warning' AND $14::text[] <@ $18::text[] AND $14::text[] <@ (
           SELECT array_agg(DISTINCT k)
             FROM wallet_check_result p
             JOIN wallet_check_run w ON w.id = p.run_id
             CROSS JOIN unnest(p.confirmed_kinds) k
            WHERE p.host = $2 AND w.started_at > $13
         ) THEN $14::text[] END,
         $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $15, $16, $17`;

const values = (runId: string, r: ServerResult, run: RunRecord): unknown[] => [
  runId,
  r.host,
  r.verdict.state,
  r.verdict.reason,
  r.tries,
  r.info?.software || null,
  r.info?.version || null,
  r.info?.tip ?? null,
  r.firstByteMs,
  r.verdict.faults.length,
  JSON.stringify(keptFaults(r.verdict.faults)),
  r.unknownFields,
  run.startedAt - CONFIRM_WITHIN_SECONDS,
  kindsOf(r.verdict.faults).sort(),
  r.range?.from ?? null,
  r.range?.to ?? null,
  r.nodeTip,
  HABITS,
];
