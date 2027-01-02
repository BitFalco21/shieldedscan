import { Hono } from "hono";
import type { Pool } from "pg";

import type { WalletServerReport } from "@/domain";
import { Cached } from "../cached";
import { readWalletServers } from "./report";

/** The private route `/wallet-servers` reads. */
export const WALLET_SERVERS_PATH = "/chain/wallet-servers";

/** A run lands once an hour. */
const REPORT_TTL_MS = 60_000;

/** A copy of this site without the checker has no tables: it has checked nothing, which is no outage. */
const NO_TABLE = "42P01";
const readOrNone = async (pool: Pick<Pool, "query">): Promise<WalletServerReport> => {
  const asOf = Math.floor(Date.now() / 1000);
  try {
    return await readWalletServers(pool, asOf);
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== NO_TABLE) throw error;
    return { run: null, servers: [], dayChecks: [], discardedSince: 0, asOf };
  }
};

/** One cached reader for a process, shared by the site's route and `/v1`, so that they cannot disagree. */
export function walletServerReader(pool: Pick<Pool, "query">) {
  const memo = new Cached<WalletServerReport>(REPORT_TTL_MS);
  return {
    report: () => memo.get(() => readOrNone(pool)),
  };
}

export type WalletServerReader = ReturnType<typeof walletServerReader>;

export function walletServerRoutes(reader: WalletServerReader): Hono {
  const app = new Hono();
  app.get(WALLET_SERVERS_PATH, async (c) => {
    try {
      return c.json(await reader.report());
    } catch {
      // An outage, never an empty list: the page says the results could not be read.
      return c.json({ error: "wallet server checks unavailable" }, 503);
    }
  });
  return app;
}
