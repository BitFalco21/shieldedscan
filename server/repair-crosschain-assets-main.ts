import { createPool } from "./pg-pool";
import { envNumber, log, requirePostgres } from "./entrypoint";
import { RateLimiter } from "./rate-limit";
import { venueSlot } from "./venue-slot";
import { withRetry } from "./venue-backfill";
import { INTENTS_BACKFILL_PAGE, INTENTS_MIN_INTERVAL_MS, fetchIntentsPage } from "./venues";
import { repairIntentsDirection, repairNativeLabels } from "./repair-crosschain-assets";
import { reconcileChainAmounts } from "./crosschain-chain-amounts";
import { hostPacer } from "./job-pacer";

/**
 * One-shot repair of NEAR Intents crossings: token labels, the leg pointers the chain check needs,
 * and ZEC amounts set from the Zcash chain. Shipped as an entrypoint in the API's image:
 *
 *   docker run --rm --network <network> --env-file <api.env> \
 *     [-e REPAIR_PHASE=natives|intents|amounts] [-e REPAIR_MAX_PAGES=<n>] [-e REPAIR_ALL_IDS=1] \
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
 *   REPAIR_PHASE              natives, intents, or amounts; unset runs natives then intents, and
 *                             amounts runs only when named, after its own dry run has been read
 *   NODE_RPC_URL              when set, the amounts phase paces itself against ingestion
 *   REPAIR_MAX_PAGES          pages per direction this run (default 20 dry, unlimited committed)
 *   REPAIR_ALL_IDS=1          walk all of history, filling every row's asset id
 *   REPAIR_COMMIT=1           write
 */

/** The page size a failing page is asked for again in, and for how many pages after it. */
const SMALL_PAGE = 20;
const SMALL_PAGE_RUN = 100;
let smallPagesLeft = 0;
const askedCursors = new Set<string>();

requirePostgres();

const commit = process.env.REPAIR_COMMIT === "1";
const phase = process.env.REPAIR_PHASE ?? "all";
if (!["all", "natives", "intents", "amounts"].includes(phase)) {
  log(`REPAIR_PHASE must be natives, intents or amounts, or unset for all (got ${phase})`);
  process.exit(1);
}
const maxPages = envNumber("REPAIR_MAX_PAGES") ?? (commit ? Number.POSITIVE_INFINITY : 20);
const pool = createPool(process.env.DATABASE_URL, { max: 2, statement_timeout: 60_000 });

try {
  if (phase === "all" || phase === "natives") {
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

  if (phase === "all" || phase === "intents") {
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
          // A stretch of history dense with swaps that stayed inside the venue makes its
          // 100-row query fail every time (measured at 2026-06-03 inbound: 500 at 100, 200 at
          // 20), so a page that keeps failing is asked for again in a smaller size.
          fetchPage: async (d, cursor) => {
            const page = (size: number) =>
              withRetry({ log }, `[${d}] page of ${size}`, () =>
                limiter.run(() => fetchIntentsPage(jwt, d, cursor, size)),
              );
            // A deposit address can recur, and a cursor on one could send the walk in a circle.
            const key = `${d}:${cursor?.lastDepositAddress ?? ""}:${cursor?.lastDepositMemo ?? ""}`;
            if (cursor !== null && askedCursors.has(key)) {
              throw new Error(`[${d}] the venue returned a cursor already read; stopping`);
            }
            askedCursors.add(key);
            // The dense stretch spans many pages: stay small for a while once one has failed.
            if (smallPagesLeft > 0) {
              smallPagesLeft -= 1;
              return page(SMALL_PAGE);
            }
            try {
              return await page(INTENTS_BACKFILL_PAGE);
            } catch (error) {
              log(`[${d}] page of ${INTENTS_BACKFILL_PAGE} kept failing; asking for ${SMALL_PAGE}`);
              smallPagesLeft = SMALL_PAGE_RUN;
              return page(SMALL_PAGE).catch((small: unknown) => {
                throw new Error(
                  `page of ${SMALL_PAGE} failed too: ${small instanceof Error ? small.message : String(small)}`,
                  { cause: error },
                );
              });
            }
          },
        },
        direction,
      );
      log(
        `intents ${direction}: ${r.pages} pages, ${r.seen} crossings seen, ${r.idsFilled} ids ` +
          `filled, ${r.relabelled} relabelled, ${r.stillUnnamed} still unnamed, ` +
          `${r.legsFilled} gained a txid or deposit address, ${r.outRevised} outbound amounts ` +
          `took the venue's swapped figure (${r.outRevisedZat} zat), ${r.outRevisionsRefused} ` +
          `outbound revisions not taken, ` +
          `${r.refused.length} refused — stopped at ${r.stop}${commit ? "" : " (dry run)"}`,
      );
      for (const id of r.refused.slice(0, 20)) log(`  refused ${id}: differs from the venue`);
      if (r.stop === "mismatch") process.exitCode = 1;
    }
  }
  if (phase === "amounts") {
    if (commit) {
      // The venue's figures as they stood, once, so a committed run can be undone by hand.
      await pool.query(
        `CREATE TABLE IF NOT EXISTS crosschain_amount_snapshot AS
           SELECT id, zec_amount_zat, usd_value_at_swap, now() AS taken_at
             FROM crosschain_transfer WHERE protocol = 'near-intents'`,
      );
      log("amounts: venue figures kept in crosschain_amount_snapshot");
    }
    const nodeRpcUrl = process.env.NODE_RPC_URL;
    const pacer = nodeRpcUrl ? hostPacer(pool, nodeRpcUrl, log, { duty: 0.5 }) : null;
    await pacer?.preflight();
    const r = await reconcileChainAmounts(pool, {
      commit,
      since: null,
      afterBatch: pacer
        ? (ms) => pacer.afterUnit(ms)
        : (ms) => new Promise((resolve) => setTimeout(() => resolve("continue"), ms)),
      log,
    });
    const v = r.verdicts;
    log(
      `amounts: ${r.seen} crossings checked — ${v.same} already equal the chain, ${v.corrected} ` +
        `${commit ? "corrected" : "would be corrected"} (chain minus stored ${r.deltaZat} zat), ` +
        `${v["no-leg"]} not visible on chain, ${v["shared-txid"]} share a transaction, ` +
        `${v["too-far"]} too far from the venue's figure to be a revision` +
        (commit ? `; ${r.written} rows written` : "") +
        ` — ${r.stop}${commit ? "" : " (dry run)"}`,
    );
    for (const [path, counts] of Object.entries(r.gaps)) {
      log(
        `  gap ${path}: ${Object.entries(counts)
          .map(([b, n]) => `${b} ${n}`)
          .join(", ")}`,
      );
    }
    for (const w of r.widest) log(`  widest ${w.id}: stored ${w.stored}, chain ${w.chain}`);
    for (const f of r.farSamples) log(`  too far ${f.id}: stored ${f.stored}, chain ${f.chain}`);
  }

  if (!commit) log("dry run: nothing written (REPAIR_COMMIT=1 to write)");
} catch (error) {
  log(`FATAL ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
