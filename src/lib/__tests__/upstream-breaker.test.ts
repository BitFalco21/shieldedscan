import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { breakerRoute, UpstreamBreaker, UpstreamOpenError } from "../upstream-breaker";
import { isTransientUpstream } from "../transient-upstream";

const failed = (path: string) => ({ path, unreachable: false });
const refused = (path: string) => ({ path, unreachable: true });

describe("UpstreamBreaker", () => {
  it("stays closed below the threshold, so a blip is still retried normally", () => {
    const b = new UpstreamBreaker({ threshold: 3 });
    b.recordFailure(failed("/a"));
    b.recordFailure(failed("/b"));
    expect(() => b.assertClosed("/x")).not.toThrow();
    expect(b.isOpen).toBe(false);
  });

  it("opens after failures on `threshold` different routes and refuses at once", () => {
    let t = 0;
    const b = new UpstreamBreaker({ threshold: 3, openMs: 30_000, now: () => t });
    for (const path of ["/chain/info", "/chain/pools", "/chain/blocks?limit=25"]) {
      b.recordFailure(failed(path));
    }
    expect(b.isOpen).toBe(true);
    expect(() => b.assertClosed("/chain/blocks")).toThrow(UpstreamOpenError);
    t = 29_999;
    expect(() => b.assertClosed("/chain/blocks")).toThrow(UpstreamOpenError);
  });

  it("a success clears its own route, whichever identifier it was about", () => {
    const b = new UpstreamBreaker({ threshold: 3 });
    b.recordFailure(failed("/chain/info"));
    b.recordFailure(failed("/chain/blocks/5"));
    b.recordSuccess("/chain/blocks/6");
    b.recordFailure(failed("/chain/pools"));
    expect(b.isOpen).toBe(false);
    b.recordFailure(failed("/chain/stats"));
    expect(b.isOpen).toBe(true);
  });

  it("forgets a failure after half a minute", () => {
    let t = 0;
    const b = new UpstreamBreaker({ now: () => t });
    b.recordFailure(failed("/a"));
    b.recordFailure(failed("/b"));
    t = 30_000;
    b.recordFailure(failed("/c"));
    expect(b.isOpen).toBe(false);
    t = 59_999;
    b.recordFailure(failed("/d"));
    b.recordFailure(failed("/e"));
    expect(b.isOpen).toBe(true);
  });

  /** What each page asks for by itself, beside the tip every one of them reads. */
  const VIEWS = {
    tx: ["/chain/transactions/f00d", "/crosschain/transfers/by-zcash-tx/f00d"],
    block: ["/chain/blocks/5", "/chain/blocks/5/transactions?limit=100"],
    address: ["/chain/addresses/t1a", "/chain/addresses/t1a/transactions?limit=10"],
  };

  it("opens at once for an API that hangs, though cached answers keep succeeding", () => {
    let t = 0;
    const b = new UpstreamBreaker({ now: () => t });
    let views = 0;
    for (const view of [VIEWS.address, VIEWS.tx, VIEWS.address, VIEWS.block]) {
      // The tip and a stored list come from Next's cache; the page's own reads time out.
      for (const cached of ["/chain/info", "/chain/pools"]) b.recordSuccess(cached);
      t += 2_000;
      for (const path of view) b.recordFailure(failed(path));
      views += 1;
      if (b.isOpen) break;
    }
    expect(b.isOpen).toBe(true);
    expect(views).toBeLessThanOrEqual(4);
  });

  it("never opens for one address the API cannot read, whatever else is being viewed", () => {
    let t = 0;
    const b = new UpstreamBreaker({ now: () => t });
    for (let i = 0; i < 500; i += 1) {
      t += 200;
      for (const path of VIEWS.address) b.recordFailure(failed(path));
      if (i % 3 === 0) b.recordSuccess("/chain/info");
      if (i % 7 === 0) for (const path of VIEWS.tx) b.recordSuccess(path);
      expect(b.isOpen).toBe(false);
    }
  });

  it("stays closed when crafted input makes different routes answer 500", () => {
    const breaker = new UpstreamBreaker();
    const paths = [
      "/chain/reorgs?limit=25&before=x",
      "/chain/mempool?page=1",
      "/chain/transactions/ab",
      "/chain/addresses/cd/transactions?limit=1",
    ];
    for (const path of paths) breaker.recordFailure({ path, unreachable: false, answered: true });
    expect(breaker.isOpen).toBe(false);
  });

  it("still opens when routes nobody can feed input to answer 500", () => {
    const breaker = new UpstreamBreaker();
    for (const path of ["/chain/info", "/chain/stats", "/chain/pools"]) {
      breaker.recordFailure({ path, unreachable: false, answered: true });
    }
    expect(breaker.isOpen).toBe(true);
  });

  it("a probe that answers 500 to crafted input frees the next probe", () => {
    let now = 0;
    const breaker = new UpstreamBreaker({ threshold: 1, openMs: 10, now: () => now });
    breaker.recordFailure({ path: "/chain/info", unreachable: false });
    now = 10;
    breaker.assertClosed("/chain/reorgs?before=x");
    breaker.recordFailure({ path: "/chain/reorgs?before=x", unreachable: false, answered: true });
    expect(() => breaker.assertClosed("/chain/info")).not.toThrow();
  });

  it("stays closed however often one route fails, whichever identifier or page it names", () => {
    const b = new UpstreamBreaker({ threshold: 3 });
    for (let i = 0; i < 50; i += 1) {
      b.recordFailure(failed(`/chain/addresses/t1${i}`));
      b.recordFailure(failed(`/chain/addresses/t1${i}/transactions?before=${i}`));
      b.recordFailure(failed(`/chain/rich-list?before=${i}`));
    }
    expect(b.isOpen).toBe(false);
  });

  it("opens on failed connections alone: an API nobody can reach fails on every route", () => {
    const b = new UpstreamBreaker({ threshold: 3 });
    for (let i = 0; i < 3; i += 1) b.recordFailure(refused("/chain/addresses/t1a"));
    expect(b.isOpen).toBe(true);
  });

  it("a probe about one identifier that fails lets the next request probe at once", () => {
    let t = 0;
    const b = new UpstreamBreaker({ threshold: 1, openMs: 1_000, now: () => t });
    b.recordFailure(failed("/chain/info"));
    t = 1_000;
    b.assertClosed("/chain/addresses/t1a");
    b.recordFailure(failed("/chain/addresses/t1a"));
    expect(() => b.assertClosed("/chain/info")).not.toThrow();
  });

  it("knows every route the adapters build around an identifier", () => {
    const sources = ["chain-api-source", "crosschain-api-source"]
      .map((name) => readFileSync(`src/data/${name}.ts`, "utf8"))
      .join("\n");
    // Any `/…/${value}`, however the value is written, with whatever path follows it.
    const templates = [...sources.matchAll(/`(\/[a-z/-]+\/)\$\{[^`]*`/g)].map(([whole, route]) => ({
      route: route!,
      path: whole.slice(1, -1).replace(/\$\{[^}]*\}/g, "xyz"),
    }));
    expect(templates.length).toBeGreaterThan(9);
    expect(templates.map(({ route }) => route)).toContain("/chain/miners/pools/");
    for (const { path } of templates) expect(breakerRoute(path), path).toMatch(/\/:id$/);
  });

  it("lets exactly ONE probe through after openMs, and keeps refusing until it reports", () => {
    let t = 0;
    const b = new UpstreamBreaker({ threshold: 1, openMs: 1_000, now: () => t });
    b.recordFailure(failed("/a"));
    t = 1_000;
    expect(() => b.assertClosed("/a")).not.toThrow(); // the probe
    expect(() => b.assertClosed("/b")).toThrow(UpstreamOpenError); // not a second one
    b.recordSuccess("/a");
    expect(b.isOpen).toBe(false);
    expect(() => b.assertClosed("/c")).not.toThrow();
  });

  it("a failed probe re-opens the circuit for another full window", () => {
    let t = 0;
    const b = new UpstreamBreaker({ threshold: 1, openMs: 1_000, now: () => t });
    b.recordFailure(failed("/a"));
    t = 1_000;
    b.assertClosed("/probe");
    b.recordFailure(failed("/probe"));
    t = 1_500;
    expect(() => b.assertClosed("/x")).toThrow(UpstreamOpenError);
    t = 2_000;
    expect(() => b.assertClosed("/x")).not.toThrow();
  });

  it("its error is TRANSIENT, so pages render DataUnavailable rather than a skew failure", () => {
    expect(isTransientUpstream(new UpstreamOpenError("/chain/info", 12_000))).toBe(true);
  });
});
