import { createPool } from "./pg-pool";
import { envNumber, log, requirePostgres } from "./entrypoint";
import { RateLimiter } from "./rate-limit";
import { venueSlot } from "./venue-slot";
import { withRetry } from "./venue-backfill";
import { INTENTS_BACKFILL_PAGE, INTENTS_MIN_INTERVAL_MS, fetchIntentsPage } from "./venues";
import { repairIntentsDirection, repairNativeLabels } from "./repair-crosschain-assets";

/**
 * One-shot repair of cross-chain token labels. Shipped as an entrypoint in the API's image:
 *
 *   docker run --rm --network <network> --env-file <api.env> \
 *     [-e REPAIR_PHASE=natives|intents] [-e REPAIR_MAX_PAGES=<n>] [-e REPAIR_ALL_IDS=1] \
 *     [-e REPAIR_COMMIT=1] <api-image> node repair-crosschain-assets.mjs
 *
 * A dry run unless `REPAIR_COMMIT=1`: it prints what it would change and writes no row and no
 * cursor; only the intents phase's slot reservations touch the shared slot row, as they must. Safe beside the running API and its poller: the natives phase is one
 * short transaction, and the intents phase reserves each request from the same shared slot the
 * poller uses (`venue-slot.ts`), so the two never send within the venue's per-key interval. That
 * needs an API image that reserves the slot too: run this only after it is deployed.
 *
 * Env:
 *   PGHOST / DATABASE_URL     required
 *   NEAR_INTENTS_API_KEY      required for the intents phase (never printed)
 *   REPAIR_PHASE              natives, intents, or unset for both (natives first)
 *   REPAIR_MAX_PAGES          pages per direction this run (default 20 dry, unlimited committed)
 *   REPAIR_ALL_IDS=1          walk all of history, filling every row's asset id
 *   REPAIR_COMMIT=1           write
 */

requirePostgres();

const commit = process.env.REPAIR_COMMIT === "1";
const phase = process.env.REPAIR_PHASE ?? "all";
if (!["all", "natives", "intents"].includes(phase)) {
  log(`REPAIR_PHASE must be natives or intents, or unset for both (got ${phase})`);
  process.exit(1);
}
const maxPages = envNumber("REPAIR_MAX_PAGES") ?? (commit ? Number.POSITIVE_INFINITY : 20);
const pool = createPool(process.env.DATABASE_URL, { max: 2, statement_timeout: 60_000 });

try {
  if (phase !== "intents") {
    const r = await repairNativeLabels(pool, commit);
    for (const c of r.byChain) {
      log(`natives: ${c.chain} → ${c.coin}: ${c.rows} rows, ${c.zecAmountZat} zat`);
    }
    const counted = r.byChain.reduce((n, c) => n + c.rows, 0);
    log(
      commit
        ? `natives: ${r.rewritten} rows rewritten`
        : `natives: ${counted} rows would be rewritten (dry run)`,
    );
  }

  if (phase !== "natives") {
    const jwt = process.env.NEAR_INTENTS_API_KEY;
    if (!jwt) throw new Error("NEAR_INTENTS_API_KEY is required for the intents phase");
    // Twice the venue's spacing locally, and every request from the slot the live poller shares.
    const limiter = new RateLimiter(
      INTENTS_MIN_INTERVAL_MS * 2,
      venueSlot(pool, "near-intents", INTENTS_MIN_INTERVAL_MS),
    );
    // Refuse rather than run uncoordinated: the slot only works while the poller reserves it too,
    // and it reserves about once a minute.
    const fresh = await pool
      .query<{ fresh: boolean }>(
        `SELECT to_regclass('venue_request_slot') IS NOT NULL
              AND EXISTS (SELECT 1 FROM venue_request_slot
                          WHERE venue = 'near-intents'
                            AND next_at_ms > (extract(epoch FROM now()) * 1000)::bigint - 180000)
              AS fresh`,
      )
      .then((r) => r.rows[0]?.fresh === true)
      .catch(() => false);
    if (!fresh) {
      throw new Error(
        "the live poller is not reserving the shared slot (no recent near-intents row): deploy the API image first",
      );
    }
    log("intents: requests share the live poller's slot");
    for (const direction of ["out", "in"] as const) {
      const r = await repairIntentsDirection(
        {
          pool,
          commit,
          maxPages,
          allIds: process.env.REPAIR_ALL_IDS === "1",
          log,
          fetchPage: (d, cursor) =>
            withRetry({ log }, `[${d}] page`, () =>
              limiter.run(() => fetchIntentsPage(jwt, d, cursor, INTENTS_BACKFILL_PAGE)),
            ),
        },
        direction,
      );
      log(
        `intents ${direction}: ${r.pages} pages, ${r.seen} crossings seen, ${r.idsFilled} ids ` +
          `filled, ${r.relabelled} relabelled, ${r.stillUnnamed} still unnamed, ` +
          `${r.refused.length} refused — stopped at ${r.stop}${commit ? "" : " (dry run)"}`,
      );
      for (const id of r.refused.slice(0, 20)) log(`  refused ${id}: differs from the venue`);
      if (r.stop === "mismatch") process.exitCode = 1;
    }
  }
  if (!commit) log("dry run: nothing written (REPAIR_COMMIT=1 to write)");
} catch (error) {
  log(`FATAL ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
