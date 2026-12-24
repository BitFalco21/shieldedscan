// @vitest-environment node
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest, resetApiBreaker } from "../api-request";

/**
 * The API's container being replaced, with a real socket: its port refuses connections for a few
 * seconds and then answers. Nothing here has an upper bound on time, so a slow machine only makes it
 * slower; the retry schedule itself is pinned on a fake clock in `chain-api-source.test.ts`.
 */

let server: Server | undefined;

/** A port nothing listens on, found by opening and closing one. */
async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => probe.once("listening", resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

afterEach(async () => {
  resetApiBreaker();
  vi.restoreAllMocks();
  if (server) await new Promise((resolve) => server?.close(resolve));
  server = undefined;
});

describe("an API that answers 500", () => {
  const config = { baseUrl: "http://api.test", token: "t" };
  const ask = async (paths: string[]) => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(new Response("{}", { status: 500 })),
    );
    for (const path of paths) await apiRequest(config, path, 0);
  };

  it("stays reachable when only a visitor's input fails", async () => {
    await ask(["/chain/reorgs?before=x", "/chain/mempool?page=1", "/chain/transactions/ab"]);
    expect((await apiRequest(config, "/chain/info", 0)).status).toBe(500);
  });

  it("closes the circuit when requests without input fail", async () => {
    await ask(["/chain/info", "/chain/stats", "/chain/pools"]);
    await expect(apiRequest(config, "/chain/blocks", 0)).rejects.toThrow(/circuit open/);
  });
});

describe("an API restart", () => {
  it("costs a slow page, not a broken one: every request waits for the server to be back", async () => {
    const port = await freePort();
    const config = { baseUrl: `http://127.0.0.1:${port}`, token: "t" };
    // The server returns once each request has been refused several times, not at a set second: on a
    // loaded machine a fixed delay could outlast the retries.
    let refusals = 0;
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (...args) => {
      try {
        return await realFetch(...args);
      } catch (error) {
        refusals += 1;
        if (refusals === 12) {
          server = createServer((_req, res) => res.end("{}")).listen(port, "127.0.0.1");
        }
        throw error;
      }
    });
    // Four routes at once, as a page asks: none may open the breaker on the others.
    const answers = await Promise.all(
      ["/chain/info", "/chain/pools", "/chain/blocks", "/chain/stats"].map((path) =>
        apiRequest(config, path, 0),
      ),
    );
    expect(answers.map((res) => res.status)).toEqual([200, 200, 200, 200]);
    expect(refusals).toBeGreaterThanOrEqual(12);
  }, 30_000);

  it("that never ends opens the breaker, and refusals are then instant", async () => {
    const config = { baseUrl: `http://127.0.0.1:${await freePort()}`, token: "t" };
    const asked = vi.spyOn(globalThis, "fetch");
    await Promise.allSettled(["/a", "/b", "/c"].map((path) => apiRequest(config, path, 0)));
    asked.mockClear();
    await expect(apiRequest(config, "/a", 0)).rejects.toThrow(/circuit open/);
    expect(asked).not.toHaveBeenCalled();
  }, 30_000);
});
