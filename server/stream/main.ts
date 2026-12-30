import { StreamReader, streamPool } from "./reader";
import { createStreamService } from "./service";

/**
 * `/v1/stream`: blocks, reorgs and new pending transactions, as server-sent events or over a WebSocket,
 * where a client can also watch transparent addresses. Read once a second from the database the
 * follower and the mempool recorder write.
 *
 * A process of its own with a read-only database login and nothing else: no node, no token. A flood of
 * listeners can cost only this process. Settings: `DATABASE_URL` or the `PG*` variables, and `PORT`.
 */

const port = Number(process.env.PORT ?? 8080);
const report = (message: string) => console.log(`${new Date().toISOString()} stream: ${message}`);

const pool = streamPool(process.env.DATABASE_URL);
const service = createStreamService({ reader: new StreamReader(pool), report });

service.server.listen(port, () => report(`listening on ${port}`));
service.start();

let stopped = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    if (stopped) return;
    stopped = true;
    report("stopping");
    void service.stop().then(() => process.exit(0));
  });
}
