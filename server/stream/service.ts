import type { Server } from "node:http";
import { Clients } from "./clients";
import { EventLog } from "./event-log";
import { Feed } from "./feed";
import { Movements } from "./movements";
import { createStreamServer } from "./http";
import type { StreamReader } from "./reader";

export const READ_EVERY_MS = 1_000;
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
  reader: Pick<StreamReader, "blocks" | "pending" | "movements">;
  report: (message: string) => void;
}

/** The whole service around one database reader: three read loops, one timer, one HTTP server. */
export function createStreamService({ reader, report }: StreamServiceDeps): StreamService {
  const now = () => Math.floor(Date.now() / 1000);
  const log = new EventLog();
  const feed = new Feed(log, now());
  const movements = new Movements();
  const clients = new Clients(log, movements);
  /** Since when a block we hold has waited for its movements. */
  let addressesBehindSince: number | null = null;
  const reportedAt = new Map<string, number>();
  const timers: NodeJS.Timeout[] = [];
  let stopping = false;

  function failed(what: string, error: unknown): void {
    if (Date.now() - (reportedAt.get(what) ?? 0) < LOG_EVERY_MS) return;
    reportedAt.set(what, Date.now());
    report(`${what} read failed: ${error instanceof Error ? error.message : String(error)}`);
  }

  /** Reads once a second, never two at a time. */
  async function loop(what: string, read: () => Promise<void>): Promise<void> {
    while (!stopping) {
      const startedAt = Date.now();
      try {
        await read();
        clients.sendAll();
      } catch (error) {
        failed(what, error);
      }
      const wait = Math.max(0, READ_EVERY_MS - (Date.now() - startedAt));
      await new Promise((resolve) => setTimeout(resolve, wait).unref());
    }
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

  const server = createStreamServer({
    log,
    feed,
    clients,
    now,
    stopping: () => stopping,
    addressesBehind: () => (addressesBehindSince === null ? 0 : now() - addressesBehindSince),
  });

  return {
    server,
    start() {
      void loop("blocks", async () => feed.onBlocks(await reader.blocks(), now()));
      void loop("pending", async () => {
        const read = await reader.pending(feed.pendingWindowStart(now()));
        feed.onPending(read, now());
      });
      void loop("addresses", readMovements);
      timers.push(
        setInterval(() => {
          feed.tick(now());
          clients.sendAll();
          clients.endExpired(now());
        }, 1_000),
        setInterval(
          () =>
            clients.heartbeat((set, watching) =>
              feed.heartbeat(
                set.channels,
                now(),
                watching ? { through: movements.through(log.chainAt(log.last)) } : undefined,
              ),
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
