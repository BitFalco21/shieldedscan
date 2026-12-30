import { describe, expect, it, vi } from "vitest";
import { ZNS_CAVEAT } from "@/domain";
import { MemoryStorePort } from "../crosschain-store";
import type { V1Error, V1Name } from "../v1/dto";
import { V1_NAMES_PATH, v1NameRoutes } from "../v1/names";
import { v1Routes } from "../v1/routes";
import type { ZnsNameSource } from "../zns-names";
import { documentedExample, shapeOf } from "./support/documented-shape";
import { primaryApp, replicaOf } from "./support/zns-replica";
import {
  EVENTS,
  eventLogOf,
  item,
  NOW_MS,
  REGISTRY,
  registryOf,
  type Row,
  SYNCED,
  tracker,
} from "./support/zns-registry";

/**
 * `/v1/names/{name}` as a public replica answers it: the real tracker over a scripted registry, the
 * primary's private route, the replica's copy, and the route. A wrong answer here can send somebody's
 * money to the wrong address, so every case asserts on the address as well as the status.
 */

const NOW = NOW_MS / 1000;
const TIP = SYNCED + 3;

const event = (name: string): Row => EVENTS.result.events.find((e) => e.name === name)!;
const OFF_CHAIN = "0".repeat(63) + "1";

/**
 * The captured registry with one name in each state. `kitty` is a claim in the tip block; `lapsing`
 * expires a minute from now; `shmoko` was released.
 */
const row = (name: string, over: Row = {}): Row => ({ ...item("0xsahand"), name, ...over });
const RELEASE: Row = {
  ...event("shmoko"),
  id: -1,
  action: "release",
  txid: "f".repeat(64),
  height: SYNCED,
};
const KITTY = row("kitty", { txid: "e".repeat(64), height: TIP, address: item("adrian").address });
const UPDATED = row("adrian", { last_action: "update", txid: "d".repeat(64), height: SYNCED });
const ROWS: Row[] = [
  ...REGISTRY.result.items.filter((r) => r.name !== "shmoko"),
  KITTY,
  row("lapsing", { expires_at: String(NOW + 60) }),
  row("offchain", { txid: OFF_CHAIN }),
  row("wrongheight", { height: SYNCED - 1 }),
  row("testaddress", { address: "utest1abc" }),
  row("twice"),
  row("twice", { address: item("adrian").address }),
  row("badexpiry", { expires_at: "soon" }),
  // A second row for the name, unreadable: which of the two is in force cannot be told.
  row("halfread"),
  row("halfread", { expires_at: "soon" }),
];

/** The log entry behind a row: the list and the log agree unless a test says otherwise. */
const entry = (r: Row, over: Row = {}): Row => ({ ...r, action: r.last_action, ...over });
const LOGGED = new Set(EVENTS.result.events.map((e) => e.name));
const LOG: Row[] = [
  ...ROWS.filter((r) => !LOGGED.has(r.name)).map((r) => entry(r)),
  ...EVENTS.result.events,
];

async function world(
  over: { rows?: Row[]; events?: Row[]; tip?: number; heights?: number[] } = {},
) {
  const clock = { now: NOW_MS };
  const { t } = tracker({
    now: () => clock.now,
    tip: over.tip ?? TIP,
    ...(over.heights ? { heights: over.heights } : {}),
    registries: [registryOf(over.rows ?? ROWS)],
    eventLogs: [eventLogOf(over.events ?? [RELEASE, ...LOG])],
    onChain: [RELEASE, KITTY, UPDATED],
  });
  await t.refresh();
  const { names, paths } = replicaOf(() => primaryApp(t));
  await names.refresh();
  return { clock, names, paths, t, ...client(names, () => clock.now) };
}

function client(source: ZnsNameSource | undefined, now: () => number = () => NOW_MS) {
  const app = v1Routes({
    store: new MemoryStorePort(),
    enabledProtocols: {},
    extensions: [{ routes: v1NameRoutes(source, now), endpoints: [V1_NAMES_PATH] }],
  });
  const get = async (name: string, query = "") => {
    const res = await app.request(`/v1/names/${encodeURIComponent(name)}${query}`);
    const body: unknown = await res.json();
    return { res, status: res.status, body: body as V1Name & V1Error };
  };
  return { app, get };
}

describe("a registered name", () => {
  it("answers with its address, and what the answer was checked against", async () => {
    const { get } = await world();
    const { status, body } = await get("adrian");
    expect(status).toBe(200);
    expect(body).toEqual({
      name: "adrian",
      status: "registered",
      address: item("adrian").address,
      expiresAt: Number(item("adrian").expires_at),
      binding: {
        action: "claim",
        txid: item("adrian").txid,
        height: item("adrian").height,
        timestamp: 1_700_000_000 + (item("adrian").height as number),
        confirmations: TIP - (item("adrian").height as number) + 1,
      },
      indexerHeight: SYNCED,
      tipHeight: TIP,
      caveat: ZNS_CAVEAT,
      asOf: NOW,
    });
  });

  it("says why there is no expiry, for one that never expires", async () => {
    const { body } = await (await world()).get("0xsahand");
    expect(body.expiresAt).toBeNull();
    expect(body.unknowns).toEqual({ expiresAt: "nonexistent" });
  });

  it("counts a binding in the tip block as one confirmation", async () => {
    const { body } = await (await world()).get("kitty");
    expect(body).toMatchObject({ status: "registered", tipHeight: TIP });
    expect(body.binding).toMatchObject({ height: TIP, confirmations: 1 });
  });

  it("never states a tip below the binding, when the block arrived during the read", async () => {
    const { body } = await (await world({ tip: TIP - 1 })).get("kitty");
    expect(body.binding!.confirmations).toBe(1);
    expect(body.tipHeight).toBe(TIP);
  });

  it.each(["ADRIAN", "Adrian.zcash", "adrian.ZEC", " adrian "])(
    "reads %j as the page does, and names what it read",
    async (typed) => {
      const { body } = await (await world()).get(typed);
      expect(body).toMatchObject({
        name: "adrian",
        status: "registered",
        address: item("adrian").address,
      });
    },
  );
});

describe("a name that points nowhere", () => {
  it("is expired from the second it lapses, whatever the age of the copy", async () => {
    const { get, clock } = await world();
    clock.now = NOW_MS + 59_000;
    expect((await get("lapsing")).body).toMatchObject({ status: "registered" });
    clock.now = NOW_MS + 60_000;
    const { body } = await get("lapsing");
    expect(body).toMatchObject({ status: "expired", address: null, expiresAt: NOW + 60 });
    expect(body.binding).not.toBeNull();
  });

  it("is released once its release is on our chain", async () => {
    const { body } = await (await world()).get("shmoko");
    expect(body).toMatchObject({ status: "released", address: null, binding: null });
  });

  it("is unregistered only when the registry has never listed it", async () => {
    const { status, body } = await (await world()).get("nobody");
    expect(status).toBe(200);
    expect(body).toMatchObject({
      name: "nobody",
      status: "unregistered",
      address: null,
      expiresAt: null,
      binding: null,
      asOf: NOW,
    });
  });
});

describe("a name our own checks excluded", () => {
  it.each(["offchain", "wrongheight", "testaddress", "twice", "badexpiry", "halfread"])(
    "%s is unverified, with no address, and never unregistered",
    async (name) => {
      const { status, body } = await (await world()).get(name);
      expect(status).toBe(200);
      expect(body).toMatchObject({ status: "unverified", address: null, binding: null });
    },
  );

  it("includes one the registry spells in a way no name may be spelt", async () => {
    const { body } = await (await world({ rows: [...ROWS, row("Shouty")] })).get("shouty");
    expect(body.status).toBe("unverified");
  });

  it("includes one whose release is not on our chain", async () => {
    const release = { ...RELEASE, txid: OFF_CHAIN };
    const { body } = await (await world({ events: [release, ...LOG] })).get("shmoko");
    expect(body.status).toBe("unverified");
  });

  it("includes one the event log binds and the list does not hold", async () => {
    const { body } = await (await world({ events: LOG })).get("shmoko");
    expect(body.status).toBe("unverified");
  });

  it("includes one listed under two spellings, whichever the log ends in", async () => {
    const other = row("Adrian", { address: item("0xsahand").address });
    const { body } = await (await world({ rows: [...ROWS, other] })).get("adrian");
    expect(body).toMatchObject({ status: "unverified", address: null });
  });

  const MOVED = entry(item("adrian"), {
    action: "update",
    txid: "f".repeat(64),
    height: SYNCED,
    address: item("0xsahand").address,
  });
  it.each([
    ["moved", [MOVED, ...LOG]],
    ["been released", [{ ...MOVED, action: "release" }, ...LOG]],
    ["had something done to it that we cannot read", [{ ...MOVED, action: "renew" }, ...LOG]],
    ["no entry at all", LOG.filter((e) => e.name !== "adrian")],
  ])("includes one still listed whose log says it has %s", async (_, events) => {
    const { get, t } = await world({ events });
    expect((await get("adrian")).body).toMatchObject({ status: "unverified", address: null });
    expect((await get("0xsahand")).body.status).toBe("registered");
    // The name page holds no address for it either, and does not call it unregistered.
    expect(t.lookupName("adrian")).toMatchObject({ registrations: [], withheld: true });
  });

  // Each differs from the listed row in one thing only.
  it.each([
    ["the transaction", { txid: "f".repeat(64) }],
    ["the action", { action: "claim" }],
    ["the address", { address: item("adrian").address }],
  ])("includes one whose newest log entry differs in %s", async (_, over) => {
    const rows = [...ROWS.filter((r) => r.name !== "adrian"), UPDATED];
    const agreeing = await world({ rows, events: [entry(UPDATED), ...LOG] });
    expect((await agreeing.get("adrian")).body.status).toBe("registered");
    const { get } = await world({ rows, events: [entry(UPDATED, over), ...LOG] });
    expect((await get("adrian")).body).toMatchObject({ status: "unverified", address: null });
  });

  it.each([7, "", " "])(
    "gives no answer about an unlisted name while a row is named %j",
    async (blank) => {
      const { get } = await world({ rows: [...ROWS, { ...item("adrian"), name: blank }] });
      const { status, body } = await get("nobody");
      expect(status).toBe(503);
      expect(body.error.code).toBe("upstream_unavailable");
      expect((await get("adrian")).body.status).toBe("registered");
    },
  );
});

describe("when we could not look", () => {
  const refused = async (r: Promise<{ res: Response; status: number; body: V1Name & V1Error }>) => {
    const { res, status, body } = await r;
    expect(status).toBe(503);
    expect(body.error.code).toBe("upstream_unavailable");
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(JSON.stringify(body)).not.toMatch(/unregistered|u1[a-z0-9]{20}/);
    return body.error.message;
  };

  it("is a 503 without a copy, and without a source", async () => {
    await refused(client({ current: () => null }).get("adrian"));
    await refused(client(undefined).get("adrian"));
  });

  it("is a 503 once the copy is ten minutes old, though the replica still holds it", async () => {
    const { get, clock } = await world();
    clock.now = NOW_MS + 600_000;
    expect((await get("adrian")).status).toBe(200);
    clock.now = NOW_MS + 601_000;
    for (const name of ["adrian", "nobody", "offchain", "shmoko"]) {
      expect(await refused(get(name))).toMatch(/too old/);
    }
  });

  it("is a 503 when the copy claims to come from the future", async () => {
    const { get, clock } = await world();
    clock.now = NOW_MS - 3_600_000;
    await refused(get("adrian"));
  });

  it("is a 503 when the registry is more than a hundred blocks behind", async () => {
    const { names } = await world();
    const table = names.current()!;
    const at = (lag: number) =>
      client({ current: () => ({ ...table, indexerHeight: table.tipHeight - lag }) });
    expect((await at(100).get("adrian")).status).toBe(200);
    expect(await refused(at(101).get("adrian"))).toMatch(/behind/);
  });
});

describe("what is not a name", () => {
  it.each([
    ["a Cyrillic letter that looks Latin", "аdrian"],
    // The Kelvin sign lower-cases to an ordinary k.
    ["the Kelvin sign", "\u212Aitty"],
    ["a full-width letter", "\uFF41drian"],
    ["a dotless i", "adr\u0131an"],
    ["a zero-width space", "adr\u200Bian"],
    ["a combining accent", "adria\u0301n"],
    ["two endings", "adrian.zcash.zec"],
    ["another ending", "adrian.eth"],
    ["a hyphen", "a-b"],
    ["64 characters", "a".repeat(64)],
    ["an ending alone", ".zcash"],
    ["a percent sign", "adr%69an"],
  ])("refuses %s, saying the rule", async (_what, typed) => {
    const { res, status, body } = await (await world()).get(typed);
    expect(status).toBe(400);
    expect(body.error).toMatchObject({ code: "invalid_parameter" });
    expect(body.error.message).toMatch(/1 to 63 .*a-z.*0-9.*\.zec.*\.zcash/);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("refuses a parameter it does not define", async () => {
    const { res, status, body } = await (await world()).get("adrian", "?network=testnet");
    expect(status).toBe(400);
    expect(body.error.code).toBe("unknown_parameter");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("the endpoint", () => {
  it("lets nothing between us and the payer keep an answer", async () => {
    const { get } = await world();
    for (const name of ["adrian", "nobody", "offchain"]) {
      expect((await get(name)).res.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("asks nobody else which name was wanted, and writes it nowhere", async () => {
    const { get, paths } = await world();
    const before = paths.length;
    const written = (["log", "info", "warn", "error"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    await get("adrian");
    await get("nobody");
    expect(paths).toHaveLength(before);
    for (const spy of written) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });

  it("has no list, no search and no lookup by address", async () => {
    const { app, get } = await world();
    for (const path of ["/v1/names", "/v1/names/", "/v1/names?q=a"]) {
      expect((await app.request(path)).status, path).toBe(404);
    }
    expect((await get(item("adrian").address as string)).status).toBe(400);
  });

  it("answers as documented", async () => {
    const { body } = await (await world()).get("adrian");
    expect(shapeOf(body)).toEqual(shapeOf(documentedExample(V1_NAMES_PATH)));
  });
});
