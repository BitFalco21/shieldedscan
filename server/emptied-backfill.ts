import type { Pool, PoolClient } from "pg";
import { rollbackQuietly } from "./pg-pool";
import type { Pacer } from "./job-pacer";
import { nextChunkSpan, preflight, spanAfterTimeout } from "./tx-count-backfill";

/**
 * The one-time fill of `chain_address_emptied` for addresses that emptied before the table existed.
 *
 * It walks the chain once in height order, which is the order `tx_transparent_io` is stored in, and
 * accumulates the totals of the addresses that hold nothing. Per address the same totals would need
 * a scattered read of every row of its history.
 *
 * `#applyBalanceDeltaAt` uses a kept row only when it ends at the address's newest block, so totals
 * that ingestion has overtaken are refused, and the walk needs no coordination beyond pacing. Totals
 * that end at the right block and are wrong would be used, so a row is written only when it comes to
 * zero and its count equals the one `address_tx_count` reached separately.
 */
const DDL = `
  CREATE UNLOGGED TABLE IF NOT EXISTS emptied_backfill (
    address      TEXT PRIMARY KEY,
    received_zat BIGINT NOT NULL DEFAULT 0,
    sent_zat     BIGINT NOT NULL DEFAULT 0,
    first_height INTEGER,
    last_height  INTEGER,
    n            BIGINT NOT NULL DEFAULT 0
  ) WITH (fillfactor = 60);
  CREATE UNLOGGED TABLE IF NOT EXISTS emptied_backfill_state (
    id             BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
    h_target       INTEGER NOT NULL,
    through_height INTEGER NOT NULL
  )`;

const STATEMENT_TIMEOUT = "57014";

/** Addresses with fewer transactions than this are cheap to re-derive, so they are not filled. */
export const MIN_TXS = 10;

export interface EmptiedStageOptions {
  pool: Pool;
  log?: (message: string) => void;
  pacer?: Pacer;
  minTxs?: number;
  /** First chunk's height span; later ones are sized from the measured rate. */
  chunk?: number;
  /** Stop after this many chunks. A later run resumes. */
  chunks?: number;
  reorgMargin?: number;
}

export interface EmptiedStageResult {
  complete: boolean;
  chunksRun: number;
  throughHeight: number;
  hTarget: number;
  abortedForIngestion: boolean;
}

/** Run `work` in one transaction on its own connection, with settings that end with it. */
async function inTransaction<T>(
  pool: Pool,
  settings: string[],
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const setting of settings) await client.query(`SET LOCAL ${setting}`);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await rollbackQuietly(client);
    throw error;
  } finally {
    client.release();
  }
}

/** Accumulate the totals in unlogged staging tables. Touches no table the site reads. */
export async function stageEmptied({
  pool,
  log = () => {},
  pacer,
  minTxs = MIN_TXS,
  chunk = 5_000,
  chunks,
  reorgMargin,
}: EmptiedStageOptions): Promise<EmptiedStageResult> {
  await pool.query(DDL);
  const readState = async () =>
    (
      await pool.query<{ h_target: number; through_height: number }>(
        "SELECT h_target, through_height FROM emptied_backfill_state WHERE id",
      )
    ).rows[0];

  let state = await readState();
  const marks = await preflight(pool, log, {
    skipHoleCheck: state !== undefined,
    ...(reorgMargin !== undefined ? { reorgMargin } : {}),
  });
  if (pacer !== undefined) await pacer.preflight();

  if (state === undefined) {
    // The candidates and the watermark commit together, so a watermark always has its candidates.
    await inTransaction(pool, ["statement_timeout = '300s'"], async (client) => {
      await client.query("TRUNCATE emptied_backfill");
      const seeded = await client.query(
        `INSERT INTO emptied_backfill (address)
         SELECT c.address FROM address_tx_count c
          WHERE c.tx_count >= $1
            AND NOT EXISTS (SELECT 1 FROM chain_address_balance b WHERE b.address = c.address)
            AND NOT EXISTS (SELECT 1 FROM chain_address_emptied e WHERE e.address = c.address)`,
        [minTxs],
      );
      await client.query(
        "INSERT INTO emptied_backfill_state (h_target, through_height) VALUES ($1, $2)",
        [marks.hTarget, marks.minHeight - 1],
      );
      log(`${seeded.rowCount ?? 0} emptied addresses with at least ${minTxs} transactions`);
    });
    await pool.query("ANALYZE emptied_backfill");
    state = (await readState())!;
  }

  const hTarget = state.h_target;
  let from = state.through_height + 1;
  let chunksRun = 0;
  let abortedForIngestion = false;

  while (from <= hTarget && (chunks === undefined || chunksRun < chunks)) {
    const to = Math.min(from + chunk - 1, hTarget);
    const startedAt = Date.now();
    try {
      // The watermark moves in the chunk's own transaction, so no chunk is ever added twice.
      await inTransaction(
        pool,
        ["work_mem = '128MB'", "statement_timeout = '180s'"],
        async (client) => {
          await client.query(
            `UPDATE emptied_backfill e
                SET received_zat = e.received_zat + d.received,
                    sent_zat     = e.sent_zat + d.sent,
                    first_height = LEAST(e.first_height, d.first_height),
                    last_height  = GREATEST(e.last_height, d.last_height),
                    n            = e.n + d.n
               FROM (SELECT address, SUM(received) AS received, SUM(sent) AS sent,
                            MIN(height) AS first_height, MAX(height) AS last_height, count(*) AS n
                       FROM (SELECT i.address, i.txid, MIN(t.block_height) AS height,
                                    COALESCE(SUM(i.value_zat) FILTER (WHERE i.io = 'out'), 0) AS received,
                                    COALESCE(SUM(i.value_zat) FILTER (WHERE i.io = 'in'), 0)  AS sent
                               FROM tx t
                               JOIN tx_transparent_io i ON i.txid = t.txid
                              WHERE t.block_height BETWEEN $1 AND $2 AND i.address IS NOT NULL
                              GROUP BY i.address, i.txid) per_tx
                      GROUP BY address) d
              WHERE e.address = d.address`,
            [from, to],
          );
          await client.query("UPDATE emptied_backfill_state SET through_height = $1", [to]);
        },
      );
    } catch (error) {
      // Too wide for this stretch of chain. The chunk rolled back whole, so a narrower one is safe.
      const smaller =
        (error as { code?: string }).code === STATEMENT_TIMEOUT
          ? spanAfterTimeout(to - from + 1)
          : null;
      if (smaller === null) throw error;
      chunk = smaller;
      log(`chunk at ${from} timed out; retrying with ${chunk} blocks`);
      continue;
    }
    const workedMs = Date.now() - startedAt;
    chunksRun += 1;
    chunk = nextChunkSpan(to - from + 1, workedMs, 15_000);
    from = to + 1;
    if (chunksRun % 10 === 1) log(`through ${to} of ${hTarget} (${workedMs} ms)`);
    if (chunksRun % 50 === 0) await pool.query("VACUUM emptied_backfill");
    if (pacer !== undefined && (await pacer.afterUnit(workedMs)) === "abort") {
      abortedForIngestion = true;
      break;
    }
  }

  return {
    complete: from > hTarget,
    chunksRun,
    throughHeight: from - 1,
    hTarget,
    abortedForIngestion,
  };
}

export interface EmptiedApplyResult {
  kept: number;
  /** Candidates whose totals do not come to zero, or whose count disagrees: paid again since. */
  skipped: number;
}

/** Copy finished totals into `chain_address_emptied`, in short transactions. */
export async function applyEmptied({
  pool,
  log = () => {},
  pacer,
  batch = 2_000,
}: {
  pool: Pool;
  log?: (message: string) => void;
  pacer?: Pacer;
  batch?: number;
}): Promise<EmptiedApplyResult> {
  const { rows } = await pool.query<{ done: boolean }>(
    "SELECT through_height >= h_target AS done FROM emptied_backfill_state WHERE id",
  );
  if (rows[0]?.done !== true) throw new Error("the walk has not finished; run the stage phase");
  if (pacer !== undefined) await pacer.preflight();

  let cursor = "";
  let kept = 0;
  for (;;) {
    const startedAt = Date.now();
    const last = await inTransaction(
      pool,
      ["lock_timeout = '5s'", "statement_timeout = '30s'"],
      async (client) => {
        // The row every block's delta locks first, so the two never insert the same address at once.
        await client.query("SELECT 1 FROM chain_rich_list_meta WHERE id FOR UPDATE");
        const page = await client.query<{ last: string | null; kept: number }>(
          `WITH page AS (
             SELECT * FROM emptied_backfill WHERE address > $1 ORDER BY address LIMIT $2
           ), kept AS (
             INSERT INTO chain_address_emptied
                    (address, received_zat, first_height, last_height, tx_count)
             SELECT p.address, p.received_zat, p.first_height, p.last_height, p.n
               FROM page p
               JOIN address_tx_count c ON c.address = p.address AND c.tx_count = p.n
              WHERE p.n > 0 AND p.received_zat = p.sent_zat
                AND NOT EXISTS (SELECT 1 FROM chain_address_balance b WHERE b.address = p.address)
             ON CONFLICT (address) DO NOTHING
             RETURNING 1
           )
           SELECT (SELECT max(address) FROM page) AS last, (SELECT count(*)::int FROM kept) AS kept`,
          [cursor, batch],
        );
        kept += page.rows[0]?.kept ?? 0;
        return page.rows[0]?.last ?? null;
      },
    );
    if (last === null) break;
    cursor = last;
    if (pacer !== undefined && (await pacer.afterUnit(Date.now() - startedAt)) === "abort") {
      throw new Error("ingestion fell behind; nothing is lost, run the apply phase again");
    }
  }
  const { rows: odd } = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM emptied_backfill p
      LEFT JOIN address_tx_count c ON c.address = p.address
      WHERE p.received_zat <> p.sent_zat OR c.tx_count IS DISTINCT FROM p.n`,
  );
  log(`kept ${kept} addresses`);
  return { kept, skipped: odd[0]?.n ?? 0 };
}

/** Compare a random sample of kept rows with the full history. Returns the addresses that differ. */
export async function verifyEmptied(
  pool: Pool,
  sample = 200,
  maxTxs = 5_000,
): Promise<{ checked: number; wrong: string[] }> {
  const { rows } = await pool.query<{ address: string; ok: boolean }>(
    `SELECT e.address,
            (d.received, d.balance, d.first_height, d.last_height, d.n)
              IS NOT DISTINCT FROM
            (e.received_zat::numeric, 0::numeric, e.first_height, e.last_height, e.tx_count) AS ok
       FROM (SELECT * FROM chain_address_emptied WHERE tx_count <= $2
              ORDER BY random() LIMIT $1) e
      CROSS JOIN LATERAL (
        SELECT SUM(CASE WHEN i.io = 'out' THEN i.value_zat ELSE 0 END)            AS received,
               SUM(CASE WHEN i.io = 'out' THEN i.value_zat ELSE -i.value_zat END) AS balance,
               MIN(i.block_height) AS first_height, MAX(i.block_height) AS last_height,
               COUNT(DISTINCT i.txid) AS n
          FROM tx_transparent_io i WHERE i.address = e.address) d`,
    [sample, maxTxs],
  );
  return { checked: rows.length, wrong: rows.filter((r) => !r.ok).map((r) => r.address) };
}

export async function dropEmptiedStaging(pool: Pool): Promise<void> {
  await pool.query("DROP TABLE IF EXISTS emptied_backfill, emptied_backfill_state");
}
