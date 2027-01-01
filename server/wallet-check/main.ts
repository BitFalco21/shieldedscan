import { envNumber, log, requirePostgres } from "../entrypoint";
import { HttpNodeRpc } from "../node-rpc";
import { createPool } from "../pg-pool";
import { checkServer } from "./check-server";
import { runOnce } from "./run";
import { CHECKED_SERVERS } from "./servers";
import { WalletCheckStore } from "./store";

/**
 * The hourly check of public light wallet servers, as its own process: it parses what strangers send,
 * so it shares nothing with the API or the follower. It reads our node and writes two tables, which its
 * database role may not create (`schema-wallet-check.sql`).
 */
const NODE_RPC_URL = process.env.NODE_RPC_URL ?? "http://zakura:8232";
const INTERVAL_MS = envNumber("CHECK_INTERVAL_MS") ?? 3_600_000;
const START_DELAY_MS = envNumber("START_DELAY_MS") ?? 300_000;
const NODE_TIMEOUT_MS = 30_000;
/** A full block with its transactions is a few megabytes of JSON. */
const MAX_NODE_ANSWER_BYTES = 32 * 1024 * 1024;
const STATEMENT_TIMEOUT_MS = 10_000;

requirePostgres("the wallet server check has no in-memory mode");

const pool = createPool(process.env.DATABASE_URL, {
  max: 2,
  statement_timeout: STATEMENT_TIMEOUT_MS,
});
const store = new WalletCheckStore(pool);
const node = new HttpNodeRpc(NODE_RPC_URL, {
  timeoutMs: NODE_TIMEOUT_MS,
  maxResponseBytes: MAX_NODE_ANSWER_BYTES,
});
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

process.on("SIGTERM", () => process.exit(0));

async function cycle(): Promise<void> {
  const run = await runOnce({
    node,
    store,
    servers: CHECKED_SERVERS,
    check: checkServer,
    now: Date.now,
    sleep,
    log,
  });
  if (run === null) return log("no new block to ask about");
  const states = run.results.map((r) => r.verdict.state);
  const count = (state: string): number => states.filter((s) => s === state).length;
  log(
    `blocks ${run.from} to ${run.to}: ` +
      (run.void === null
        ? `${count("complete")} complete, ${count("behind")} behind, ${count("warning")} with a warning, ${count("no_answer")} without an answer`
        : `void, ${run.void}`),
  );
}

// A restart does not ask everybody again: the next run is due an hour after the last one began. And never at
// once: a run that ends the process leaves no record, and would start again in a loop.
const last = await store.lastStartedAt();
let due = Math.max(last === null ? 0 : last * 1000 + INTERVAL_MS, Date.now() + START_DELAY_MS);
log(`checking ${CHECKED_SERVERS.length} wallet servers every ${INTERVAL_MS / 60_000} minutes`);
for (;;) {
  await sleep(Math.max(0, due - Date.now()));
  due = Date.now() + INTERVAL_MS;
  try {
    await cycle();
  } catch (error) {
    log(`run failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
