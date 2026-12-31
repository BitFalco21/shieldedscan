import type { Server } from "node:http";
import { Clients } from "./clients";
import { EventLog } from "./event-log";
import { SERVED_CHANNELS } from "./events";
import { Feed } from "./feed";
import { MAX_MINED_LISTED } from "./mined";
import { Movements } from "./movements";
import { KEEP_MINED_BLOCKS, PendingPayments } from "./payments";
import { createStreamServer } from "./http";
import type { StreamReader } from "./reader";

export const READ_EVERY_MS = 1_000;
/** Our poller asks the swap protocols once a minute: reading faster would tell nothing sooner. */
export const READ_SWAPS_EVERY_MS = 5_000;
/** How long one round may resolve pending payments before what is held is read again. */
const RESOLVE_MS = 500;
/** One statement each: bodies at a time, and spent outputs, each a probe that may go to the disk. */
const SIDES_AT_ONCE = 20;
const OWNERS_AT_ONCE = 200;
export const HEARTBEAT_EVERY_MS = 20_000;
/** How long a stop waits for the last bytes to leave. */
const STOP_GRACE_MS = 5_000;
/** One line per kind of failure a minute: a database that is down fails twice a second. */
const LOG_EVERY_MS = 60_000;

export interface StreamService {
  server: Server;
  start(): void;
  stop(): Promise<void>;
}

export interface StreamServiceDeps {
  reader: Pick<
    StreamReader,
    "blocks" | "pending" | "movements" | "held" | "sides" | "owners" | "mined" | "swaps"
  >;
  report: (message: string) => void;
}

/** The whole service around one database reader: a loop for each read, two timers, one HTTP server. */
export function createStreamService({ reader, report }: StreamServiceDeps): StreamService {
  const now = () => Math.floor(Date.now() / 1000);
  const log = new EventLog();
  const feed = new Feed(log, now());
  const movements = new Movements();
  const payments = new PendingPayments(now());
  const clients = new Clients(log, movements, payments);
  /** Since when a block we hold has waited for its movements. */
  let addressesBehindSince: number | null = null;
  const reportedAt = new Map<string, number>();
  /** Ends the pause of each loop that is in one. */
  const wakeUps = new Map<string, () => void>();
  const timers: NodeJS.Timeout[] = [];
  let stopping = false;

  function failed(what: string, error: unknown): void {
    if (Date.now() - (reportedAt.get(what) ?? 0) < LOG_EVERY_MS) return;
    reportedAt.set(what, Date.now());
    report(`${what} read failed: ${error instanceof Error ? error.message : String(error)}`);
  }

  /** Reads once a second, or at another pace, and never two at a time. */
  async function loop(
    what: string,
    read: () => Promise<void>,
    everyMs = READ_EVERY_MS,
  ): Promise<void> {
    while (!stopping) {
      const startedAt = Date.now();
      try {
        await read();
        clients.sendAll();
      } catch (error) {
        failed(what, error);
      }
      const wait = Math.max(0, everyMs - (Date.now() - startedAt));
      await new Promise<void>((resolve) => {
        wakeUps.set(what, resolve);
        setTimeout(resolve, wait).unref();
      });
      wakeUps.delete(what);
    }
  }

  /** What was announced has more to tell: those loops read now, not at their next second. */
  function wakeOnNews(before: number, loops: readonly string[]): void {
    if (log.last === before) return;
    for (const what of loops) wakeUps.get(what)?.();
  }

  /** Oldest first, one block a statement. A failure ends the round; the next second tries again. */
  async function readMovements(): Promise<void> {
    while (!stopping) {
      const chain = log.chainAt(log.last);
      const block = movements.nextMissing(chain);
      if (block === null) {
        addressesBehindSince = null;
        return;
      }
      addressesBehindSince ??= now();
      const read = await reader.movements(block);
      // It has just left the chain, which the blocks read is about to say.
      if (read === null) return;
      movements.put(block.hash, read, log.chainAt(log.last));
      clients.sendAll();
    }
  }

  /** What our node holds, then whose it is: the newest first, within the time a round has. */
  async function readPayments(): Promise<void> {
    const told = movements.through(log.chainAt(log.last))?.height ?? 0;
    payments.onRead(await reader.held(told - KEEP_MINED_BLOCKS), now());
    const until = Date.now() + RESOLVE_MS;
    const failures: unknown[] = [];
    // One that fails must not hold up the others: it is asked about last from then on.
    const attempt = async (txids: string[], read: () => Promise<void>) => {
      await read().catch((error: unknown) => {
        failures.push(error);
        payments.onFailed(txids);
      });
    };
    while (!payments.roundOver && Date.now() < until && !stopping) {
      const txids = payments.toLoad(SIDES_AT_ONCE);
      if (txids.length > 0) {
        await attempt(txids, async () => {
          for (const { txid, ...side } of await reader.sides(txids)) payments.onLoaded(txid, side);
        });
      }
      const asked = payments.toResolve(OWNERS_AT_ONCE);
      if (asked !== null) {
        await attempt([asked.txid], async () =>
          payments.onResolved(asked, await reader.owners(asked.outputs)),
        );
      }
    }
    payments.roundDone(payments.roundOver && failures.length === 0, now());
    if (failures.length > 0) throw failures[0];
  }

  /** The transactions of each block announced, oldest first. */
  async function readMined(): Promise<void> {
    for (let entry = feed.nextMined; entry !== null && !stopping; entry = feed.nextMined) {
      if (entry.block.txCount > MAX_MINED_LISTED) feed.onMined(entry, null, now());
      else {
        const read = await reader.mined(entry.block).catch((error: unknown) => {
          feed.onMinedFailed(entry, now());
          throw error;
        });
        // It has just left the chain, which the blocks read is about to say.
        if (read === null) return;
        feed.onMined(entry, read, now());
      }
      clients.sendAll();
    }
    feed.onMinedDone(now());
  }

  async function readSwaps(): Promise<void> {
    const { from, writtenSince } = feed.swapBounds(now());
    feed.onSwaps(await reader.swaps(from, writtenSince), now());
  }

  const server = createStreamServer({
    log,
    feed,
    clients,
    now,
    stopping: () => stopping,
    late: () => ({
      addresses: addressesBehindSince === null ? 0 : now() - addressesBehindSince,
      mined: feed.minedBehind(now()),
      payments: now() - payments.readAt,
    }),
  });

  return {
    server,
    start() {
      void loop("blocks", async () => {
        const read = await reader.blocks();
        const before = log.last;
        feed.onBlocks(read, now());
        wakeOnNews(before, ["addresses", "mined"]);
      });
      void loop("pending", async () => {
        const read = await reader.pending(feed.pendingWindowStart(now()));
        const before = log.last;
        feed.onPending(read, now());
        wakeOnNews(before, ["payments"]);
      });
      void loop("addresses", readMovements);
      void loop("payments", readPayments);
      void loop("mined", readMined);
      if (SERVED_CHANNELS.includes("swaps")) void loop("swaps", readSwaps, READ_SWAPS_EVERY_MS);
      timers.push(
        setInterval(() => {
          feed.tick(now());
          payments.tick(now());
          clients.sendAll();
          clients.endExpired(now());
        }, 1_000),
        setInterval(
          () =>
            clients.heartbeat((set, watching) =>
              feed.heartbeat(set.channels, now(), {
                ...(watching.addresses
                  ? { addresses: { through: movements.through(log.chainAt(log.last)) } }
                  : {}),
                ...(watching.pending ? { pending: payments.state } : {}),
              }),
            ),
          HEARTBEAT_EVERY_MS,
        ),
      );
    },
    async stop() {
      stopping = true;
      for (const timer of timers) clearInterval(timer);
      clients.endAll();
      await new Promise<void>((resolve) => {
        const deadline = setTimeout(() => {
          server.closeAllConnections();
          resolve();
        }, STOP_GRACE_MS);
        const sweep = setInterval(() => server.closeIdleConnections(), 50);
        server.close(() => {
          clearTimeout(deadline);
          clearInterval(sweep);
          resolve();
        });
      });
    },
  };
}
