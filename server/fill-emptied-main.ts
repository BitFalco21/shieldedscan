import { createPool } from "./pg-pool";
import { hostPacer } from "./job-pacer";
import { applyEmptied, dropEmptiedStaging, stageEmptied, verifyEmptied } from "./emptied-backfill";
import { envNumber, log, requirePostgres } from "./entrypoint";

/**
 * Fill `chain_address_emptied` once (`emptied-backfill.ts`), an entrypoint in the follower's image.
 * Run it with a follower that maintains the table already running, one phase at a time:
 *
 *   FILL_PHASE=stage     walk the chain into staging tables; resumable
 *   FILL_PHASE=apply     copy the finished totals over
 *   FILL_PHASE=verify    compare a random sample with the full history (read-only)
 *   FILL_PHASE=cleanup   drop the staging tables
 *
 * Env: PGHOST/DATABASE_URL (required), NODE_RPC_URL (for the pacer), FILL_CHUNKS, FILL_MIN_TXS,
 * FILL_DUTY, FILL_SAMPLE.
 */
requirePostgres();

const pool = createPool(process.env.DATABASE_URL, { max: 2 });
const pacer = () =>
  hostPacer(pool, process.env.NODE_RPC_URL ?? "http://zakura:8232", log, {
    duty: envNumber("FILL_DUTY") ?? 0.5,
  });

try {
  const phase = process.env.FILL_PHASE;
  if (phase === "stage") {
    const chunks = envNumber("FILL_CHUNKS");
    const minTxs = envNumber("FILL_MIN_TXS");
    const r = await stageEmptied({
      pool,
      log,
      pacer: pacer(),
      ...(chunks !== undefined ? { chunks } : {}),
      ...(minTxs !== undefined ? { minTxs } : {}),
    });
    const why = r.abortedForIngestion ? "stopped because ingestion fell behind" : "stopped early";
    log(
      `through ${r.throughHeight} of ${r.hTarget}: ${r.complete ? "COMPLETE" : `${why}, re-run`}`,
    );
  } else if (phase === "apply") {
    const r = await applyEmptied({ pool, log, pacer: pacer() });
    log(`${r.kept} kept, ${r.skipped} skipped because their totals do not add up`);
  } else if (phase === "verify") {
    const r = await verifyEmptied(pool, envNumber("FILL_SAMPLE"));
    log(`${r.checked} checked, ${r.wrong.length} wrong${r.wrong.map((a) => `\n  ${a}`).join("")}`);
    if (r.wrong.length > 0) process.exitCode = 1;
  } else if (phase === "cleanup") {
    await dropEmptiedStaging(pool);
    log("staging tables dropped");
  } else {
    throw new Error("FILL_PHASE must be stage, apply, verify or cleanup");
  }
} catch (error) {
  log(`FATAL ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
