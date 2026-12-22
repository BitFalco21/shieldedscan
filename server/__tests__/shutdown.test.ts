import type { Server } from "node:http";
import { Agent, get as httpGet } from "node:http";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { createDrain } from "../shutdown";

/** Stopping a real HTTP server: what is in flight finishes, what is idle closes, nothing new starts. */

const agents: Agent[] = [];
afterEach(() => {
  for (const a of agents.splice(0)) a.destroy();
});

async function start() {
  const app = new Hono();
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let entered = () => {};
  const inFlight = new Promise<void>((resolve) => (entered = resolve));
  app.get("/quick", (c) => c.text("quick"));
  app.get("/slow", async (c) => {
    entered();
    await held;
    return c.text("whole answer");
  });
  const drain = createDrain(app.fetch);
  const server = await new Promise<Server>((resolve) => {
    const s = serve({ fetch: drain.fetch, port: 0, hostname: "127.0.0.1" }, () =>
      resolve(s as Server),
    );
  });
  const { port } = server.address() as AddressInfo;
  const agent = new Agent({ keepAlive: true });
  agents.push(agent);
  const get = (path: string) =>
    new Promise<{ status: number; body: string; connection: string | undefined }>((ok, fail) => {
      httpGet({ host: "127.0.0.1", port, path, agent }, (res) => {
        let body = "";
        res.on("data", (d) => (body += String(d)));
        res.on("end", () =>
          ok({ status: res.statusCode ?? 0, body, connection: res.headers.connection }),
        );
        res.on("error", fail);
      }).on("error", fail);
    });
  return { drain, server, get, release: () => release(), inFlight };
}

describe("createDrain", () => {
  it("lets a request in flight finish whole, and tells its client to close", async () => {
    const { drain, server, get, release, inFlight } = await start();
    const slow = get("/slow");
    await inFlight;
    const drained = drain.drain(server, 5_000);
    setTimeout(release, 150);
    expect(await slow).toEqual({ status: 200, body: "whole answer", connection: "close" });
    expect(await drained).toBe(true);
  });

  it("does not wait for a kept-alive connection with nothing on it", async () => {
    const { drain, server, get } = await start();
    expect((await get("/quick")).body).toBe("quick");
    const began = Date.now();
    expect(await drain.drain(server, 5_000)).toBe(true);
    expect(Date.now() - began).toBeLessThan(1_000);
  });

  it("accepts no new connection while it drains", async () => {
    const { drain, server, get, release, inFlight } = await start();
    const slow = get("/slow");
    await inFlight;
    const drained = drain.drain(server, 5_000);
    await expect(get("/quick")).rejects.toThrow(/ECONNREFUSED/);
    release();
    await slow;
    await drained;
  });

  it("gives up at the deadline rather than holding the process open", async () => {
    const { drain, server, get, inFlight } = await start();
    const slow = get("/slow").catch((error: Error) => error);
    await inFlight;
    expect(await drain.drain(server, 200)).toBe(false);
    expect(await slow).toBeInstanceOf(Error);
  });
});
