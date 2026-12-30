import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { isPublicPath } from "../public-paths";
import { resolveZnsName } from "../zns-names";
import { parseZnsNames, ZNS_NAMES_PATH, znsNamesRoutes } from "../zns-names-link";
import { primaryApp, replicaOf } from "./support/zns-replica";
import { item, NOW_MS, tracker } from "./support/zns-registry";

/**
 * How a replica holds the names: a whole copy, taken from the primary on a timer, judged by the same
 * rules wherever it is read. What must never happen is a half-read copy, or an old one that looks new.
 */

const NOW = NOW_MS / 1000;

async function warmTracker(now: () => number = () => NOW_MS) {
  const { t } = tracker({ now });
  await t.refresh();
  return t;
}

const wireOf = async (t: Awaited<ReturnType<typeof warmTracker>>) =>
  (await (await znsNamesRoutes(t).request(ZNS_NAMES_PATH)).json()) as Record<string, unknown>;

describe("the primary's route", () => {
  it("needs the token, and is never cached", async () => {
    expect(isPublicPath(ZNS_NAMES_PATH)).toBe(false);
    const res = await znsNamesRoutes(await warmTracker()).request(ZNS_NAMES_PATH);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("is a 503 until the first snapshot", async () => {
    const res = await znsNamesRoutes(tracker().t).request(ZNS_NAMES_PATH);
    expect(res.status).toBe(503);
  });
});

describe("a replica's copy", () => {
  it("gives every name the answer the primary's own copy gives", async () => {
    const t = await warmTracker();
    const { names } = replicaOf(() => primaryApp(t));
    expect(names.current()).toBeNull();
    await names.refresh();
    const [here, there] = [t.current()!, names.current()!];
    expect(there.byName.size).toBe(81);
    for (const name of [...here.byName.keys(), "nobody"]) {
      expect(resolveZnsName(there, name, NOW)).toEqual(resolveZnsName(here, name, NOW));
    }
  });

  it("survives the primary restarting, keeping the age it was read at", async () => {
    const t = await warmTracker();
    let primary: Hono | null = primaryApp(t);
    const { names, logs } = replicaOf(() => primary);
    await names.refresh();
    const held = names.current();
    // Down, then up again with nothing read yet: neither is a reason to forget or to renew.
    primary = null;
    await names.refresh();
    primary = primaryApp(tracker().t);
    await names.refresh();
    expect(names.current()).toBe(held);
    expect(held!.asOf).toBe(NOW);
    expect(logs).toHaveLength(1);
    primary = primaryApp(await warmTracker(() => NOW_MS + 120_000));
    await names.refresh();
    expect(names.current()!.asOf).toBe(NOW + 120);
    expect(logs).toHaveLength(2);
  });

  it("refuses a primary of another version whole, and keeps what it held", async () => {
    const t = await warmTracker();
    const wire = await wireOf(t);
    const other = new Hono().get(ZNS_NAMES_PATH, (c) => c.json({ ...wire, version: 2 }));
    let primary = primaryApp(t);
    const { names } = replicaOf(() => primary);
    await names.refresh();
    const held = names.current();
    for (const next of [other, new Hono()]) {
      primary = next;
      await names.refresh();
      expect(names.current()).toBe(held);
    }
  });
});

describe("parseZnsNames", () => {
  it("takes the copy whole or not at all", async () => {
    const wire = await wireOf(await warmTracker());
    expect(parseZnsNames(wire)).not.toBeNull();
    const names = wire.names as Record<string, unknown>[];
    const withFirst = (over: Record<string, unknown>) => ({
      ...wire,
      names: [{ ...names[0], ...over }, ...names.slice(1)],
    });
    for (const broken of [
      null,
      {},
      { ...wire, asOf: null },
      { ...wire, tipHeight: "9" },
      { ...wire, indexerHeight: -1 },
      { ...wire, unnamedRows: undefined },
      { ...wire, names: undefined },
      { ...wire, released: undefined },
      { ...wire, unverified: undefined },
      { ...wire, unverified: [7] },
      withFirst({ name: "Not A Name" }),
      withFirst({ name: names[1]!.name }),
      withFirst({ address: "t1abc" }),
      withFirst({ txid: "" }),
      withFirst({ height: null }),
      withFirst({ timestamp: null }),
      withFirst({ lastAction: "RELEASE" }),
      withFirst({ expiresAt: undefined }),
      withFirst({ expiresAt: "soon" }),
    ]) {
      expect(parseZnsNames(broken), JSON.stringify(broken)?.slice(0, 200)).toBeNull();
    }
  });

  it("carries an address only for a name that passed every check", async () => {
    const { t } = tracker({ missing: [item("adrian").txid as string] });
    await t.refresh();
    const wire = await wireOf(t);
    expect(wire.unverified).toEqual(["adrian"]);
    expect(JSON.stringify(wire)).not.toContain(item("adrian").address);
  });
});
