import { afterEach, describe, expect, it, vi } from "vitest";
import { agentRoutes } from "../index";
import { FIXTURE_NOW_MS, makeChain, makeV1 } from "../testing/fixture-world";

/** `make_table` is offered only where it was asked for, at the switch and at the route. */

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("the table switch", () => {
  it.each([
    [undefined, false],
    ["0", false],
    ["1", true],
  ])("AGENT_TABLES_ENABLED=%s", async (value, on) => {
    vi.resetModules();
    vi.stubEnv("EXPLORER_API_TOKEN", "x".repeat(32));
    vi.stubEnv("AGENT_TABLES_ENABLED", value);
    const config = await import("../../app/config");
    expect(config.AGENT_TABLES_ENABLED).toBe(on);
  });

  it.each([
    [{}, false],
    [{ tables: true }, true],
  ])("a route mounted with %j", async (deps, on) => {
    let sent = "";
    const app = agentRoutes({
      v1: makeV1(),
      chain: makeChain(),
      now: () => FIXTURE_NOW_MS,
      budget: { check: async () => ({ allowed: true, tokensUsed: 0 }), record: async () => {} },
      streamer: async function* (p) {
        sent = JSON.stringify(p);
        yield { type: "content", text: "Words." };
        yield { type: "done", finishReason: "stop", toolCalls: [], usage: null };
      },
      ...deps,
    });
    const res = await app.request("/agent/ask", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "hello" }] }),
    });
    await res.text();
    expect(sent).not.toBe("");
    expect(sent.includes("make_table")).toBe(on);
  });
});
