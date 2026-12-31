import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryStorePort } from "../crosschain-store";
import { RateLimiter } from "../rate-limit";
import { pollOnce, type IngestDeps } from "../venue-poll";

/** The two NEAR Intents reads share one health: a direction that fails alone must show in it. */

const T0 = 1_800_000_000;

afterEach(() => vi.unstubAllGlobals());

const INTO_ZCASH = "toChainId";

describe("NEAR Intents' health", () => {
  function world(failing: string | null) {
    const w = { failing, at: T0 };
    vi.stubGlobal("fetch", async (url: string) =>
      w.failing !== null && url.includes(w.failing)
        ? new Response("", { status: 500 })
        : new Response("[]", { status: 200 }),
    );
    const store = new MemoryStorePort();
    const deps: IngestDeps = {
      store,
      midgardVenues: {},
      intentsJwt: "test",
      intentsLimiter: new RateLimiter(0),
      now: () => w.at * 1000,
      log: () => undefined,
    };
    const health = async () => (await store.health(["near-intents"], w.at))[0]!;
    /** One poll a minute. */
    const polls = async (from: number, to: number) => {
      for (let tick = from; tick <= to; tick += 1) {
        await pollOnce(deps, tick);
        w.at += 60;
      }
      w.at -= 60;
    };
    return Object.assign(w, { health, polls });
  }

  it("is as old as the older of its two directions", async () => {
    const w = world(null);
    await w.polls(0, 1);
    expect((await w.health()).lastSuccessAt).toBe(T0);
    w.failing = INTO_ZCASH;
    w.at += 60;
    await w.polls(2, 13);
    expect(await w.health()).toMatchObject({ lastSuccessAt: T0, live: false });
    w.failing = null;
    w.at += 60;
    await w.polls(14, 14);
    expect((await w.health()).lastSuccessAt).toBe(w.at - 60);
  });

  it("goes stale when one of them never answers from the start", async () => {
    const w = world(INTO_ZCASH);
    await w.polls(0, 15);
    expect(await w.health()).toMatchObject({ lastSuccessAt: T0, live: false });
  });
});
