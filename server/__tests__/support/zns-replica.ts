import { Hono } from "hono";
import { RemoteZnsNames, znsNamesRoutes } from "../../zns-names-link";
import type { ZnsNameSource } from "../../zns-names";

const AUTH = "Bearer test-token";

/** The primary's private route behind its token, in process. */
export function primaryApp(source: ZnsNameSource): Hono {
  const app = new Hono();
  app.use("*", async (c, next) => {
    if (c.req.header("authorization") !== AUTH) return c.json({ error: "unauthorized" }, 401);
    await next();
  });
  app.route("/", znsNamesRoutes(source));
  return app;
}

/** A replica whose requests land on `primary()`, or fail as a network error while it is null. */
export function replicaOf(primary: () => Hono | null) {
  const logs: string[] = [];
  const paths: string[] = [];
  const names = new RemoteZnsNames({
    url: "http://primary",
    authorization: AUTH,
    log: (m) => logs.push(m),
    fetch: (async (input: string, init?: RequestInit) => {
      const app = primary();
      if (app === null) throw new TypeError("fetch failed");
      const path = input.replace("http://primary", "");
      paths.push(path);
      return app.request(path, init);
    }) as typeof fetch,
  });
  return { names, logs, paths };
}
