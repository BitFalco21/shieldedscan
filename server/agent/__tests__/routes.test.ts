import { AGENT_MODELS } from "@/domain";
import { TURN_RESERVE_TOKENS } from "../budget";
import { describe, expect, it } from "vitest";
import { ProviderError, type CompletionParams, type StreamEvent } from "../chat-client";
import { ModelAllowance } from "../model-allowance";
import { PROVIDERS } from "../provider";
import {
  agentRoutes,
  describeWait,
  MAX_ASK_BODY_BYTES,
  MAX_SLOW_IN_FLIGHT,
  type AgentRouteDeps,
  type BudgetPort,
} from "../index";
import { AdmissionGate } from "../../admission-gate";
import { makeChain, makeV1 } from "../testing/fixture-world";

/**
 * The HTTP boundary of /agent/ask, tested like v1-routes.test.ts tests /v1: via app.request, with
 * no server and no network. The streamer is scripted; everything else (guard, loop, tools against
 * the real /v1 routing, SSE serialisation) is real.
 */

function scripted(turns: StreamEvent[][]) {
  const calls: CompletionParams[] = [];
  async function* streamer(params: CompletionParams): AsyncGenerator<StreamEvent> {
    calls.push(params);
    const turn = turns.shift();
    if (turn === undefined) throw new Error("script exhausted");
    for (const e of turn) yield e;
  }
  return { streamer, calls };
}

const answer = (text: string): StreamEvent[] => [
  { type: "content", text },
  {
    type: "done",
    finishReason: "stop",
    toolCalls: [],
    usage: { promptTokens: 900, completionTokens: 40 },
  },
];

function okBudget(): BudgetPort & { recorded: { tokensIn: number; tokensOut: number }[] } {
  const recorded: { tokensIn: number; tokensOut: number }[] = [];
  return {
    recorded,
    check: async () => ({ allowed: true, tokensUsed: 0 }),
    record: async (_now, tokensIn, tokensOut) => {
      recorded.push({ tokensIn, tokensOut });
    },
  };
}

function app(
  turns: StreamEvent[][] = [answer("Ironwood is the fourth shielded pool.")],
  budget: BudgetPort = okBudget(),
) {
  const { streamer, calls } = scripted(turns);
  return { app: agentRoutes({ v1: makeV1(), chain: makeChain(), budget, streamer }), calls };
}

const ask = (body: unknown) =>
  new Request("http://localhost/agent/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

describe("POST /agent/ask", () => {
  it("streams SSE: status, sanitised deltas, sources, done", async () => {
    const res = await app().app.request(ask({ messages: [{ role: "user", content: "hi" }] }));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/event-stream");
    const body = await res.text();
    expect(body).toContain("event: status");
    // Deltas may split at any construct-safe boundary; the answer is their concatenation.
    const answerText = [...body.matchAll(/event: delta\ndata: (.+)/g)]
      .map(([, json]) => (JSON.parse(json!) as { text: string }).text)
      .join("");
    expect(answerText).toBe("Ironwood is the fourth shielded pool.");
    expect(body).toContain("event: sources");
    expect(body).toContain('"stopReason":"complete"');
  });

  it("rejects an invalid body with the /v1 error envelope, before any model call", async () => {
    const { app: a, calls } = app();
    const res = await a.request(ask({ messages: [], sessionId: "x" }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string }; requestId: string; asOf: number };
    expect(body.error.code).toBe("invalid_request");
    expect(typeof body.requestId).toBe("string");
    expect(calls).toHaveLength(0);
  });

  it("rejects a non-JSON body as invalid_request, not a crash", async () => {
    const res = await app().app.request(
      new Request("http://localhost/agent/ask", { method: "POST", body: "not json" }),
    );
    expect(res.status).toBe(400);
  });

  it("answers 503 budget_exhausted when the day's meter is full — and never calls the model", async () => {
    const spent: BudgetPort = {
      check: async () => ({ allowed: false, tokensUsed: 5_000_000, retryAfterSeconds: 720 }),
      record: async () => {},
    };
    const { app: a, calls } = app([answer("never")], spent);
    const res = await a.request(ask({ messages: [{ role: "user", content: "hi" }] }));
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("budget_exhausted");
    expect(body.error.message).toMatch(/resting/);
    // The allowance refills continuously, so the refusal says when — in the header a client can act
    // on and in the sentence a reader sees. Never "midnight UTC".
    expect(res.headers.get("Retry-After")).toBe("720");
    expect(body.error.message).toMatch(/back in about 12 minutes/);
    expect(body.error.message).not.toMatch(/midnight/);
    expect(calls).toHaveLength(0);
  });

  it("describes a wait coarsely, as the estimate it is", () => {
    expect(describeWait(4)).toBe("10 seconds");
    expect(describeWait(47)).toBe("50 seconds");
    expect(describeWait(720)).toBe("12 minutes");
    expect(describeWait(3_000)).toBe("50 minutes");
    expect(describeWait(7_200)).toBe("2 hours");
  });

  it("fails closed when the budget meter is unreachable", async () => {
    const broken: BudgetPort = {
      check: async () => {
        throw new Error("connection refused");
      },
      record: async () => {},
    };
    const { app: a } = app([answer("never")], broken);
    const res = await a.request(ask({ messages: [{ role: "user", content: "hi" }] }));
    expect(res.status).toBe(503);
  });

  it("records the turn's usage against the meter", async () => {
    const budget = okBudget();
    const { app: a } = app([answer("hello")], budget);
    await (await a.request(ask({ messages: [{ role: "user", content: "hi" }] }))).text();
    expect(budget.recorded).toEqual([{ tokensIn: 900, tokensOut: 40 }]);
  });

  it("charges at least a turn's reserve when the turn is cut off before usage arrives", async () => {
    async function* cutOff(): AsyncGenerator<StreamEvent> {
      yield { type: "content", text: "partial" };
      throw new Error("visitor disconnected");
    }
    const budget = okBudget();
    const a = agentRoutes({ v1: makeV1(), chain: makeChain(), budget, streamer: () => cutOff() });
    await (await a.request(ask({ messages: [{ role: "user", content: "hi" }] }))).text();
    const total = budget.recorded.reduce((n, r) => n + r.tokensIn + r.tokensOut, 0);
    expect(total).toBeGreaterThanOrEqual(TURN_RESERVE_TOKENS);
  });

  it("charges the reserve when a finished turn reported no usage at all", async () => {
    const budget = okBudget();
    const noUsage: StreamEvent[] = [
      { type: "content", text: "hello" },
      { type: "done", finishReason: "stop", toolCalls: [], usage: null },
    ];
    const { app: a } = app([noUsage], budget);
    await (await a.request(ask({ messages: [{ role: "user", content: "hi" }] }))).text();
    const total = budget.recorded.reduce((n, r) => n + r.tokensIn + r.tokensOut, 0);
    expect(total).toBeGreaterThanOrEqual(TURN_RESERVE_TOKENS);
  });

  it("frees the slot when the clock runs out on a page that has stopped reading", async () => {
    const budget = okBudget();
    async function* endless(): AsyncGenerator<StreamEvent> {
      for (;;) {
        yield { type: "content", text: "The pool balance is public. ".repeat(50) };
        await new Promise((r) => setTimeout(r, 1));
      }
    }
    const a = agentRoutes({
      v1: makeV1(),
      chain: makeChain(),
      budget,
      // As the real client: it stops when told to.
      streamer: async function* (_params, signal) {
        for await (const event of endless()) {
          if (signal.aborted) throw new Error("aborted");
          yield event;
        }
      },
      turnTimeoutMs: 100,
    });
    const res = await a.request(ask({ messages: [{ role: "user", content: "hi" }] }));
    expect(res.status).toBe(200); // and its body is never read
    // The meter is written straight after the slot is released.
    await expect.poll(() => budget.recorded.length, { timeout: 2_000 }).toBe(1);
  });

  it("frees the slot soon after a page stops reading, long before the turn's clock", async () => {
    const budget = okBudget();
    const a = agentRoutes({
      v1: makeV1(),
      chain: makeChain(),
      budget,
      streamer: async function* (_params, signal) {
        while (!signal.aborted) {
          yield { type: "content", text: "The pool balance is public. ".repeat(50) };
          await new Promise((r) => setTimeout(r, 1));
        }
        throw new Error("aborted");
      },
      writeTimeoutMs: 100,
    });
    const res = await a.request(ask({ messages: [{ role: "user", content: "hi" }] }));
    expect(res.status).toBe(200); // and its body is never read
    await expect.poll(() => budget.recorded.length, { timeout: 2_000 }).toBe(1);
  });

  it("runs no turn for a page on another site, preflight or not", async () => {
    const budget = okBudget();
    const { app: a } = app(undefined, budget);
    const post = (headers: Record<string, string>) =>
      a.request(
        new Request("http://localhost/agent/ask", {
          method: "POST",
          headers: { "Content-Type": "text/plain", ...headers },
          body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
        }),
      );
    expect((await post({ Origin: "https://evil.example" })).status).toBe(403);
    expect((await post({ Origin: "null" })).status).toBe(403);
    expect(budget.recorded).toHaveLength(0);
    expect((await post({ Origin: "https://shieldedscan.xyz" })).status).toBe(200);
    expect((await post({})).status).toBe(200);
  });

  it("a model failure mid-stream becomes an SSE error event, not a broken pipe", async () => {
    async function* failing(): AsyncGenerator<StreamEvent> {
      yield { type: "content", text: "partial" };
      throw new Error("provider fell over");
    }
    const a = agentRoutes({
      v1: makeV1(),
      chain: makeChain(),
      budget: okBudget(),
      streamer: () => failing(),
    });
    const res = await a.request(ask({ messages: [{ role: "user", content: "hi" }] }));
    const body = await res.text();
    expect(body).toContain("event: error");
    expect(body).toContain("upstream_unavailable");
    // The provider's own words never reach the visitor.
    expect(body).not.toContain("fell over");
  });

  it("GET on /agent/ask is not a route", async () => {
    const res = await app().app.request("http://localhost/agent/ask");
    expect([404, 405]).toContain(res.status);
  });

  /**
   * The origins the page is actually served from. The `.netlify.app` forms matter: branch deploys
   * are `<branch>--shieldedscan.netlify.app` and PR previews are
   * `deploy-preview-<n>--shieldedscan.netlify.app`, and omitting them would block the preflight
   * from exactly the deployments the agent is tested on.
   */
  it.each([
    "https://shieldedscan.xyz",
    "https://www.shieldedscan.xyz",
    "https://testnet.shieldedscan.xyz",
    "https://shieldedscan.netlify.app",
    "https://worktree-ai-agent--shieldedscan.netlify.app",
    "https://deploy-preview-42--shieldedscan.netlify.app",
    "http://localhost:3000",
  ])("allows the browser origin %s", async (origin) => {
    const res = await app().app.request(
      new Request("http://localhost/agent/ask", {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "content-type",
        },
      }),
    );
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(origin);
  });

  it.each([
    "https://evil.example",
    // Suffix spoofing: a host that merely ends with our name is not ours.
    "https://notshieldedscan.xyz",
    "https://shieldedscan.xyz.evil.example",
    "https://shieldedscan.netlify.app.evil.example",
    // Someone else's Netlify site must not be able to spend our budget from a browser.
    "https://someone-else.netlify.app",
  ])("refuses the foreign origin %s", async (origin) => {
    const res = await app().app.request(
      new Request("http://localhost/agent/ask", {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "content-type",
        },
      }),
    );
    expect(res.headers.get("Access-Control-Allow-Origin")).not.toBe(origin);
  });

  it("answers CORS preflight so the browser can call cross-origin", async () => {
    const res = await app().app.request(
      new Request("http://localhost/agent/ask", {
        method: "OPTIONS",
        headers: {
          Origin: "https://shieldedscan.xyz",
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "content-type",
        },
      }),
    );
    expect(res.status).toBeLessThan(300);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeTruthy();
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
  });

  it("GET /agent/health answers without touching budget or model", async () => {
    const res = await app().app.request("http://localhost/agent/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});

// ------------------------------------------------------------- request size and admission limits

describe("request body ceiling", () => {
  it("refuses an oversized body at the wire, with the error envelope, before parsing it", async () => {
    // The gate caps messages in characters after `c.req.json()` has buffered the whole body; this
    // is the byte ceiling in front of that. The JSON is well-formed, so only the size refuses it.
    const filler = "x".repeat(MAX_ASK_BODY_BYTES + 1024);
    const res = await app().app.request(ask({ messages: [{ role: "user", content: filler }] }));
    expect(res.status).toBe(413);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("invalid_request");
  });

  it("still accepts a body just under the ceiling", async () => {
    // Under the byte ceiling and over the character cap: the character gate must answer, which
    // proves the byte limit did not swallow a request it should have passed on.
    const filler = "x".repeat(2_000);
    const res = await app().app.request(ask({ messages: [{ role: "user", content: filler }] }));
    expect(res.status).toBe(400);
  });
});

describe("AdmissionGate", () => {
  it("admits up to the slot count immediately", async () => {
    const gate = new AdmissionGate(2, 2, 1_000);
    expect(await gate.acquire()).toBe("admitted");
    expect(await gate.acquire()).toBe("admitted");
    expect(gate.inFlight).toBe(2);
  });

  it("hands a freed slot to the longest-waiting caller, in order", async () => {
    const gate = new AdmissionGate(1, 4, 1_000);
    await gate.acquire();
    const order: string[] = [];
    const a = gate.acquire().then((r) => order.push(`a:${r}`));
    const b = gate.acquire().then((r) => order.push(`b:${r}`));
    expect(gate.waiting).toBe(2);
    gate.release();
    await a;
    expect(order).toEqual(["a:admitted"]);
    expect(gate.inFlight).toBe(1);
    gate.release();
    await b;
    expect(order).toEqual(["a:admitted", "b:admitted"]);
  });

  it("refuses on the spot once the waiting room is full", async () => {
    const gate = new AdmissionGate(1, 1, 1_000);
    await gate.acquire();
    const waiting = gate.acquire();
    expect(await gate.acquire()).toBe("full");
    gate.release();
    expect(await waiting).toBe("admitted");
  });

  it("times out a waiter and leaves the counts consistent", async () => {
    const gate = new AdmissionGate(1, 4, 20);
    await gate.acquire();
    expect(await gate.acquire()).toBe("timeout");
    expect(gate.waiting).toBe(0);
    expect(gate.inFlight).toBe(1);
    // A later release with nobody waiting must not go negative or wake a ghost.
    gate.release();
    expect(gate.inFlight).toBe(0);
    expect(await gate.acquire()).toBe("admitted");
  });

  it("drops a waiter whose caller went away, without taking a slot for it", async () => {
    const gate = new AdmissionGate(1, 4, 1_000);
    await gate.acquire();
    const ctl = new AbortController();
    const waiting = gate.acquire(ctl.signal);
    ctl.abort();
    expect(await waiting).toBe("timeout");
    expect(gate.waiting).toBe(0);
    gate.release();
    expect(gate.inFlight).toBe(0);
  });

  it("the route answers 503 with Retry-After when neither a slot nor a place to wait is free", async () => {
    // A streamer that never ends holds its slot; the gate's bounds turn the ninth caller's wait
    // into a refusal rather than a hang. Exercised through a gate-sized script: eight hung turns,
    // sixteen waiters, then one refusal.
    const hung: StreamEvent[][] = [];
    async function* neverEnds(): AsyncGenerator<StreamEvent> {
      yield { type: "content", text: "…" };
      await new Promise<void>(() => {});
    }
    void hung;
    const routes = agentRoutes({
      v1: makeV1(),
      chain: makeChain(),
      budget: okBudget(),
      streamer: neverEnds,
    });
    const body = { messages: [{ role: "user", content: "hi" }] };
    const pending = Array.from({ length: 8 + 16 }, () => routes.request(ask(body)));
    // Every slot and every waiting place is now taken; the next caller is told to come back.
    const refused = await routes.request(ask(body));
    expect(refused.status).toBe(503);
    expect(refused.headers.get("Retry-After")).toBe("5");
    const envelope = (await refused.json()) as { error: { code: string } };
    expect(envelope.error.code).toBe("rate_limited");
    void pending;
  });
});

describe("the model and effort a reader picks", () => {
  const question = [{ role: "user", content: "hi" }];
  const build = (over: Partial<AgentRouteDeps> = {}, turns = [answer("hello")]) => {
    const { streamer, calls } = scripted(turns);
    const routes = agentRoutes({
      v1: makeV1(),
      chain: makeChain(),
      budget: okBudget(),
      streamer,
      provider: PROVIDERS.tinfoil,
      models: AGENT_MODELS,
      ...over,
    });
    return { app: routes, calls };
  };
  const errorOf = async (res: Response) =>
    ((await res.json()) as { error: { code: string; message: string } }).error;

  it("reach the host as its own names, and the page as what answered", async () => {
    const { app: a, calls } = build();
    const res = await a.request(ask({ messages: question, model: "kimi", effort: "max" }));
    const body = await res.text();
    expect(calls[0]).toMatchObject({ model: "kimi-k3-1-pro", effort: "max", maxTokens: 32_000 });
    expect(body.startsWith('event: model\ndata: {"model":"kimi","effort":"max"}')).toBe(true);
  });

  it("default to DeepSeek on auto, so a page that sends neither still works", async () => {
    const { app: a, calls } = build();
    const body = await (await a.request(ask({ messages: question }))).text();
    expect(calls[0]).toMatchObject({ model: PROVIDERS.tinfoil.model, effort: "none" });
    expect(body).toContain('{"model":"deepseek","effort":"auto"}');
  });

  it("are refused when they are not on the list, before any model call", async () => {
    const { app: a, calls } = build();
    for (const extra of [
      { model: "gpt" },
      { model: null },
      { effort: "none" },
      { effort: "XHIGH" },
      { model: "glm", effort: "xhigh" },
    ]) {
      const res = await a.request(ask({ messages: question, ...extra }));
      expect(res.status, JSON.stringify(extra)).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  it("cannot be a model the page does not offer today", async () => {
    const { app: a, calls } = build({ models: undefined });
    for (const model of ["glm", "kimi"]) {
      expect((await a.request(ask({ messages: question, model }))).status).toBe(400);
    }
    const offered = await a.request(ask({ messages: question, model: "deepseek" }));
    expect(await offered.text()).toContain('"stopReason":"complete"');
    expect(calls).toHaveLength(1);
  });

  it("name the way on when the host in use does not serve the model", async () => {
    const { app: a, calls } = build({ provider: PROVIDERS["near-ai"] });
    const res = await a.request(ask({ messages: question, model: "glm" }));
    expect(res.status).toBe(503);
    expect(await errorOf(res)).toEqual({
      code: "choice_unavailable",
      message: "GLM-5.3 is not offered now — choose DeepSeek V4.1 Flash to go on",
    });
    expect(calls).toHaveLength(0);
  });

  it("never switch by themselves: a busy model says so and answers nothing", async () => {
    const busy = async function* (): AsyncGenerator<StreamEvent> {
      throw new ProviderError(429, "tinfoil answered 429: slow down, key sk-1");
    };
    const { app: a } = build({ streamer: busy });
    const body = await (await a.request(ask({ messages: question, model: "kimi" }))).text();
    expect(body).toContain("Kimi K3.1 Pro is busy — try again shortly, or choose DeepSeek");
    expect(body).not.toContain("sk-1");
    expect(body).not.toContain("event: delta");
  });

  it("rest one model on its own share and leave the others answering", async () => {
    const allowance = new ModelAllowance(1_000_000);
    allowance.record("kimi", Date.now(), 1_000_000);
    const { app: a } = build({ allowance });
    const refused = await a.request(ask({ messages: question, model: "kimi" }));
    expect(refused.status).toBe(503);
    expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await errorOf(refused)).message).toMatch(/resting.*choose DeepSeek V4\.1 Flash/);
    expect((await a.request(ask({ messages: question }))).status).toBe(200);
  });

  it("cannot fill every slot with the slowest questions", async () => {
    let finish = () => {};
    const finished = new Promise<void>((resolve) => (finish = resolve));
    const slow = async function* (p: CompletionParams): AsyncGenerator<StreamEvent> {
      if (p.effort === "max") await finished;
      yield* answer("ok");
    };
    const { app: a } = build({ streamer: slow });
    // The slots, and everyone who may wait for one.
    const asked = Array.from({ length: MAX_SLOW_IN_FLIGHT + 6 }, async () =>
      (await a.request(ask({ messages: question, effort: "max" }))).text(),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    const refused = await a.request(ask({ messages: question, effort: "max" }));
    expect(refused.status).toBe(503);
    expect((await errorOf(refused)).message).toMatch(/too many max questions/);
    const quick = await a.request(ask({ messages: question }));
    expect(await quick.text()).toContain('"stopReason":"complete"');
    finish();
    for (const body of await Promise.all(asked)) {
      expect(body).toContain('"stopReason":"complete"');
    }
    // Every slot came back.
    const after = await a.request(ask({ messages: question, effort: "max" }));
    expect(after.status).toBe(200);
  });
});
