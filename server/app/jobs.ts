import type { Pool } from "pg";
import { AddressCountTracker } from "../address-counts";
import { BlockArrivalTracker } from "../block-arrival";
import { ReserveTracker } from "../exchange-reserves";
import { LabelFlowTracker } from "../label-flows";
import { ADDRESS_LABELS, EXCHANGE_MEMBERS, nu8Height } from "@/domain";
import { CoinAgeTracker } from "../coin-age";
import {
  FeeConventionTracker,
  feeConventionBackfillActive,
  otherChainPassBusy,
} from "../fee-convention";
import { reconcileChainAmounts } from "../crosschain-chain-amounts";
import { backfillFxRates, refreshRecentFxRates } from "../fx-history";
import { hostPacer } from "../job-pacer";
import { MempoolRecorder, PostgresMempoolStore, mempoolRecorderPool } from "../mempool-recorder";
import { MempoolWaitTracker } from "../mempool-waits-tracker";
import { HttpNodeRpc } from "../node-rpc";
import { createPool } from "../pg-pool";
import { IS_TESTNET, NETWORK } from "./config";
import { PoolUsageTracker, chainDayExtent } from "../pool-usage";
import { QuantumTracker } from "../quantum";
import { backfillPriceHistory, refreshRecentPrices } from "../price-history";
import { DayFactsTracker } from "../day-facts";
import { PastBalancesTracker } from "../past-balances";
import { TransparentTracker, transparentDaysToCompute } from "../transparent-daily";

/** The primary's background jobs: work no request waits for, kept off the request path. */

type Log = (message: string) => void;

const HISTORY_REFRESH_MS = 6 * 60 * 60 * 1000;

/**
 * Backfill a history table once now, then refresh its recent days on a timer. Neither is awaited
 * and a failure is only logged: a third-party source must never delay the API listening, and its
 * outage must never stop the chain routes. The upserts are idempotent, so a backfill on every boot
 * is safe.
 */
function backfillThenRefresh(
  job: {
    name: string;
    /** What a failed backfill leaves, for its log line. */
    keeps: string;
    backfill: () => Promise<unknown>;
    refresh: () => Promise<unknown>;
  },
  log: Log,
): void {
  void job.backfill().catch((e: unknown) => {
    log(`${job.name}: backfill failed, ${job.keeps} — ${String(e)}`);
  });
  setInterval(() => {
    void job.refresh().catch((e: unknown) => {
      log(`${job.name}: refresh failed — ${String(e)}`);
    });
  }, HISTORY_REFRESH_MS).unref();
}

/**
 * Daily ZEC/USD closes and daily USD→currency rates: a ZEC amount in another currency is the day's
 * close times the day's rate. On a tiny pool of their own, so a slow third-party fetch writing
 * thousands of rows cannot hold connections the request path needs.
 */
export function startPriceAndFxHistory(databaseUrl: string | undefined, log: Log): void {
  const pool = createPool(databaseUrl, { max: 2 });
  backfillThenRefresh(
    {
      name: "price history",
      keeps: "prices stay as they were",
      backfill: () => backfillPriceHistory(pool, log),
      refresh: () => refreshRecentPrices(pool, log),
    },
    log,
  );
  backfillThenRefresh(
    {
      name: "fx rates",
      keeps: "rates stay as they were",
      backfill: () => backfillFxRates(pool, log),
      refresh: () => refreshRecentFxRates(pool, log),
    },
    log,
  );
}

/**
 * The day-grained trackers that walk the chain index: per-pool usage with its anonymity set,
 * transparent volume and active addresses, and every transparent address's transaction count.
 * Kept by the API's primary rather than the follower, so ingestion never pauses, and each on two
 * connections of its own and the host pacer, so a first pass over the whole chain yields to
 * ingestion between units.
 */
export function startChainTrackers(databaseUrl: string | undefined, nodeRpcUrl: string, log: Log) {
  const pacerFor = (pool: Pool) => () => hostPacer(pool, nodeRpcUrl, log);

  const usagePool = createPool(databaseUrl, { max: 2, statement_timeout: 30_000 });
  // The anonymity-set read needs the node's note-commitment tree sizes, on a client of its own.
  const usageRpc = new HttpNodeRpc(nodeRpcUrl);
  new PoolUsageTracker({
    pool: usagePool,
    trees: (height) => usageRpc.getBlockTrees(height),
    pacer: pacerFor(usagePool),
    log,
  }).start();
  log("pool usage tracker started");

  // Block age on arrival per day and mining pool: small range reads of `block`, on two
  // connections of its own so a slow window read never holds back the pool days.
  const arrivalPool = createPool(databaseUrl, { max: 2, statement_timeout: 30_000 });
  new BlockArrivalTracker({ pool: arrivalPool, pacer: pacerFor(arrivalPool), log }).start();
  log("block arrival tracker started");

  // A tracker of its own, because its first pass is the whole chain and must not hold back the
  // pool days. The day statement sets its own longer bound.
  const transparentPool = createPool(databaseUrl, { max: 2, statement_timeout: 60_000 });
  new TransparentTracker({ pool: transparentPool, pacer: pacerFor(transparentPool), log }).start();
  log("transparent tracker started");

  // Its first pass is a second walk of the whole io table, so it waits until the transparent
  // backfill has caught up: one chain-wide pass at a time beside ingestion.
  const addressCountPool = createPool(databaseUrl, { max: 2, statement_timeout: 60_000 });
  new AddressCountTracker({
    pool: addressCountPool,
    pacer: pacerFor(addressCountPool),
    log,
    ready: async () => {
      const extent = await chainDayExtent(addressCountPool, Math.floor(Date.now() / 1000));
      if (extent === null) return true;
      const pending = await transparentDaysToCompute(addressCountPool, extent.first, extent.last);
      // The newest three are recomputed on every pass; anything more is the backfill.
      return pending.length <= 3 && !feeConventionBackfillActive();
    },
  }).start();
  log("address count tracker started");

  // The labelled exchange addresses' daily balances: a walk of ~35 addresses' rows, after the
  // transparent backfill for the same reason as the counts. The labels are mainnet addresses, so
  // the tracker itself refuses any other network, on top of this function being mainnet-only.
  const reservePool = createPool(databaseUrl, { max: 2, statement_timeout: 60_000 });
  new ReserveTracker({
    pool: reservePool,
    network: NETWORK,
    members: EXCHANGE_MEMBERS,
    pacer: pacerFor(reservePool),
    log,
    ready: async () => {
      const extent = await chainDayExtent(reservePool, Math.floor(Date.now() / 1000));
      if (extent === null) return true;
      const pending = await transparentDaysToCompute(reservePool, extent.first, extent.last);
      return pending.length <= 3 && !feeConventionBackfillActive();
    },
  }).start();
  log("exchange reserve tracker started");

  // Block intervals, versions, output types and the largest transactions, per day. Its history is a
  // walk of the io table too, so it waits for the transparent backfill like the others.
  const dayFactsPool = createPool(databaseUrl, { max: 2, statement_timeout: 60_000 });
  new DayFactsTracker({
    pool: dayFactsPool,
    pacer: pacerFor(dayFactsPool),
    log,
    ready: async () => {
      const extent = await chainDayExtent(dayFactsPool, Math.floor(Date.now() / 1000));
      if (extent === null) return true;
      const pending = await transparentDaysToCompute(dayFactsPool, extent.first, extent.last);
      return pending.length <= 3 && !feeConventionBackfillActive();
    },
  }).start();
  log("day facts tracker started");

  // Checkpoints for busy addresses' past balances, and each month's final rich list. Three
  // connections, so a month's end does not wait behind a walk.
  const pastBalancesPool = createPool(databaseUrl, { max: 3, statement_timeout: 60_000 });
  new PastBalancesTracker({
    pool: pastBalancesPool,
    pacer: pacerFor(pastBalancesPool),
    log,
    ready: async () => {
      const extent = await chainDayExtent(pastBalancesPool, Math.floor(Date.now() / 1000));
      if (extent === null) return true;
      const pending = await transparentDaysToCompute(pastBalancesPool, extent.first, extent.last);
      return pending.length <= 3 && !feeConventionBackfillActive();
    },
  }).start();
  log("past balances tracker started");

  // Every transaction touching a labelled address, for the exchange flows: after the transparent
  // backfill like the reserves, and on mainnet only for the same reason.
  const labelFlowPool = createPool(databaseUrl, { max: 2, statement_timeout: 60_000 });
  new LabelFlowTracker({
    pool: labelFlowPool,
    network: NETWORK,
    addresses: Object.keys(ADDRESS_LABELS),
    pacer: pacerFor(labelFlowPool),
    log,
    ready: async () => {
      const extent = await chainDayExtent(labelFlowPool, Math.floor(Date.now() / 1000));
      if (extent === null) return true;
      const pending = await transparentDaysToCompute(labelFlowPool, extent.first, extent.last);
      return pending.length <= 3 && !feeConventionBackfillActive();
    },
  }).start();
  log("label flow tracker started");

  // Fees against ZIP 317's convention. The newest days are kept at any hour; the history runs
  // only inside its nightly window, and only once no other chain-wide pass is running (the other
  // first passes above wait for it in turn). Node bodies for the ~1% the index cannot split go
  // through a client of its own, two calls at a time.
  const feeConventionPool = createPool(databaseUrl, { max: 2, statement_timeout: 60_000 });
  const feeConventionRpc = new HttpNodeRpc(nodeRpcUrl, {
    timeoutMs: 10_000,
    limits: { maxInFlight: 2, maxWaitMs: 10_000 },
  });
  new FeeConventionTracker({
    pool: feeConventionPool,
    network: NETWORK === "testnet" ? "testnet" : "mainnet",
    rpc: { transaction: (txid) => feeConventionRpc.getRawTransaction(txid) },
    upgrades: async () =>
      Object.values((await feeConventionRpc.getBlockchainInfo()).upgrades ?? {}).flatMap((u) =>
        typeof u.activationheight === "number" ? [{ activationHeight: u.activationheight }] : [],
      ),
    pacer: pacerFor(feeConventionPool),
    log,
    busy: () => otherChainPassBusy(feeConventionPool, Math.floor(Date.now() / 1000)),
  }).start();
  log("fee convention tracker started");

  // How long transactions waited to be mined, from the mempool recorder's rows and the index: a
  // few primary-key probes per transaction of the newest three days.
  const mempoolWaitPool = createPool(databaseUrl, { max: 1, statement_timeout: 60_000 });
  new MempoolWaitTracker({
    pool: mempoolWaitPool,
    network: NETWORK,
    pacer: pacerFor(mempoolWaitPool),
    log,
  }).start();
  log("mempool wait tracker started");

  // Coin age keeps a seeded matrix current, one probe per input: it does nothing until seeded.
  const coinAgePool = createPool(databaseUrl, { max: 2, statement_timeout: 60_000 });
  new CoinAgeTracker({ pool: coinAgePool, pacer: pacerFor(coinAgePool), log }).start();
  log("coin age tracker started");

  // Quantum readiness: the transparent pool split by whether its public keys are on chain, and the
  // cost of a post-quantum spend, hourly. /quantum is mainnet's page, so the tracker is too.
  if (NETWORK === "mainnet") {
    const quantumPool = createPool(databaseUrl, { max: 1, statement_timeout: 60_000 });
    new QuantumTracker({
      pool: quantumPool,
      nu8Height: nu8Height("mainnet"),
      pacer: pacerFor(quantumPool),
      log,
    }).start();
    log("quantum tracker started");
  }

  // NEAR Intents payouts into Zcash set from the chain, for those the follower indexed since the
  // last pass. Three days back covers a payout indexed late; the history is the repair's.
  const chainAmountPool = createPool(databaseUrl, { max: 1, statement_timeout: 30_000 });
  const reconcile = () =>
    reconcileChainAmounts(chainAmountPool, {
      commit: true,
      since: Math.floor(Date.now() / 1000) - CHAIN_AMOUNT_LOOKBACK_SEC,
    })
      .then((r) => {
        if (r.written > 0) {
          log(
            `chain amounts: ${r.written} set from the chain, ${r.verdicts["too-far"]} too far ` +
              `from the venue's to take`,
          );
        }
      })
      .catch((error: unknown) =>
        log(`chain amounts failed: ${error instanceof Error ? error.message : String(error)}`),
      );
  setTimeout(reconcile, 60_000).unref();
  setInterval(reconcile, CHAIN_AMOUNT_INTERVAL_MS).unref();
  log("chain amount reconcile started");
}

const CHAIN_AMOUNT_INTERVAL_MS = 10 * 60_000;
const CHAIN_AMOUNT_LOOKBACK_SEC = 3 * 86_400;

/**
 * The mempool recorder (`mempool-recorder.ts`): the primary only. Isolated from every
 * request path: one pool of two connections with a short statement bound, and two node clients of
 * its own, so a slow node or database delays only the recorder. The poll's client allows two
 * reads at once; the body client one call at a time, each cut at two seconds.
 */
export function startMempoolRecorder(
  databaseUrl: string | undefined,
  nodeRpcUrl: string,
  log: Log,
): void {
  const pool = mempoolRecorderPool(databaseUrl);
  const pollRpc = new HttpNodeRpc(nodeRpcUrl, {
    timeoutMs: 2_500,
    limits: { maxInFlight: 2, maxWaitMs: 1_000 },
  });
  const bodyRpc = new HttpNodeRpc(nodeRpcUrl, {
    timeoutMs: 2_000,
    limits: { maxInFlight: 1, maxWaitMs: 2_000 },
  });
  const recorder = new MempoolRecorder({
    rpc: {
      mempool: () => pollRpc.getRawMempoolVerbose(),
      tip: async () => {
        const info = await pollRpc.getBlockchainInfo();
        return { height: info.blocks, hash: info.bestblockhash };
      },
      transaction: (txid) => bodyRpc.getRawTransaction(txid),
    },
    store: new PostgresMempoolStore(pool),
    keepGoneSec: IS_TESTNET ? 86_400 : undefined,
    log,
  });
  pool.on("error", (error) => {
    log(`mempool recorder pool: ${String(error)}`);
    recorder.connectionLost();
  });
  recorder.start();
  log("mempool recorder started");
}
