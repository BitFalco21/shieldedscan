import { Hono } from "hono";

import {
  WALLET_CHECK_INTERVAL_SECONDS,
  WALLET_CHECK_STALE_SECONDS,
  isWalletCheckStale,
  type WalletServerReport,
  type WalletServerStatus,
} from "@/domain";
import { MAINNET_SITE_URL } from "@/lib/network";
import type { WalletServerReader } from "../wallet-check/routes";
import type { V1Unknowns } from "./dto";
import { routeGroupErrors, setCache } from "./http";
import { rejectUnknown } from "./params";

/**
 * `/v1/wallet-servers`: what public light wallet servers sent us, held against our own node every hour.
 * The same reader as the `/wallet-servers` page. It ranks nobody and recommends nobody.
 */
export const V1_WALLET_SERVERS_PATH = "/v1/wallet-servers";

const NOTES = [
  "complete: every shielded transaction of the compared blocks was there, unchanged and in order, in the answer to one request of ours. It does not say what a server sends to others, nor that it is safe or private.",
  "warning: two answers and a later check showed the same fault. One in a block is listed for a day after it, whatever came since; no-tree-size and order, which are ways its software writes answers, only while the newest answer has them. checking: seen just now and not yet confirmed, so without details.",
  "behind and stuck (more than 100 blocks): no fault in the blocks compared, which are none when comparedTo is null. no_answer says nothing about its data.",
  "Servers are in alphabetical order, which is no ranking.",
  "Fees and transparent parts are not compared. Anyone can repeat a check with a node of their own: npm run check:wallet-server in our public repository.",
];

/** The wire shape, built field by field so that a rename in the domain cannot reach strangers. */
const serverBody = (s: WalletServerStatus) => ({
  host: s.host,
  state: s.state,
  reason: s.reason,
  faultKinds: s.faultKinds,
  faults: s.faults.map((f) => ({
    height: f.height,
    kind: f.kind,
    txid: f.txid,
    field: f.field,
    expected: f.expected,
    received: f.received,
  })),
  software: s.software,
  version: s.version,
  tip: s.tip,
  blocksBehind: s.blocksBehind,
  firstAnswerMs: s.firstByteMs,
  comparedFrom: s.comparedFrom,
  comparedTo: s.comparedTo,
  last7d: {
    checks: s.week.checks,
    answered: s.week.answered,
    complete: s.week.complete,
    warnings: s.week.warnings,
  },
  last24h: s.day,
});

/** Nulls a reader could take for a finding: nothing here is hidden by the chain. */
function unknownsOf(report: WalletServerReport): V1Unknowns {
  const unknowns: V1Unknowns = {};
  if (report.run === null) unknowns["data.run"] = "unmeasured";
  report.servers.forEach((s, i) => {
    const at = `data.servers.${i}`;
    if (s.state !== "no_answer") unknowns[`${at}.reason`] = "nonexistent";
    for (const [field, value] of Object.entries({
      software: s.software,
      version: s.version,
      tip: s.tip,
      blocksBehind: s.blocksBehind,
      firstAnswerMs: s.firstByteMs,
      comparedFrom: s.comparedFrom,
      comparedTo: s.comparedTo,
    }))
      if (value === null) unknowns[`${at}.${field}`] = "unmeasured";
  });
  return unknowns;
}

export function walletServersBody(report: WalletServerReport) {
  const { run } = report;
  return {
    source: { name: "ShieldedScan", url: `${MAINNET_SITE_URL}/wallet-servers` },
    data: {
      run: run && {
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        fromHeight: run.fromHeight,
        toHeight: run.toHeight,
        toHash: run.toHash,
        shieldedTransactions: run.shieldedTxs,
      },
      stale: isWalletCheckStale(report),
      discardedSince: report.discardedSince,
      servers: report.servers.map(serverBody),
      last24hChecks: report.dayChecks,
      intervalSeconds: WALLET_CHECK_INTERVAL_SECONDS,
      staleAfterSeconds: WALLET_CHECK_STALE_SECONDS,
    },
    unknowns: unknownsOf(report),
    notes: NOTES,
    asOf: report.asOf,
  };
}

export function v1WalletServerRoutes(reader: WalletServerReader): Hono {
  const app = new Hono();
  app.onError(
    routeGroupErrors("the wallet server checks could not be read just now; retry shortly"),
  );
  app.get(V1_WALLET_SERVERS_PATH, async (c) => {
    rejectUnknown(c.req.query(), []);
    const report = await reader.report();
    setCache(c, "nodes");
    return c.json(walletServersBody(report));
  });
  return app;
}
