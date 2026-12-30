import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import type { AddressActivityWindow } from "../address-activity";
import type { PastBalance, PastBlock } from "../past-balances";
import type { AddressValueExtremes } from "../address-extremes";
import type { LiveNodeRow, NetmapReader, NetmapSnapshot } from "../netmap/snapshot";
import { v1AddressWindowRoutes } from "../v1/address-windows";
import { V1_MINING_PATH, v1MiningRoutes } from "../v1/mining";
import { v1NodesRoutes } from "../v1/network-nodes";
import { documentedExample, shapeOf } from "./support/documented-shape";

/**
 * The third batch on `/v1`: the node map, mining terms and per-address windows. Each against a
 * stub, so the HTTP contract — strictness, the envelope, what is withheld — is pinned without a
 * database; the reads behind them are the existing, separately-tested functions.
 */

const NOW = 1_791_100_000;
const T_ADDR = "t1Rv4exT7bqhZqi2j7xz8bUHDMxwosrjADU";

function snapshot(): NetmapSnapshot {
  // Cast rather than annotated: the `nu7-readiness` branch adds `best_height` to the row, and a
  // fixture carrying it must typecheck on both sides of that merge.
  const live = (host: string, network: string, ua: string, over = {}): LiveNodeRow =>
    ({
      host,
      best_height: 3_505_000,
      port: 8233,
      network,
      user_agent: ua,
      protocol_version: 170_140,
      ping_ms: 40,
      first_seen: NOW - 86_400 * 20,
      last_reachable: NOW - 60,
      country: "DE",
      city: "Falkenstein",
      lat: 50.5,
      lon: 12.4,
      asn: 24940,
      asn_org: "Hetzner Online GmbH",
      tor_exit: false,
      reached: 10,
      attempted: 40,
      ...over,
    }) as LiveNodeRow;
  return {
    at: NOW,
    live: [
      live("203.0.113.7", "ipv4", "/Zebra:2.5.0/"),
      live("2001:db8::17", "ipv6", "/Zakura:1.5.0/", { asn: 16276, asn_org: "OVH SAS" }),
      live(
        "abcdefghijklmnopqrstuvwxyz234567abcdefghijklmnopqrstuvwx.onion",
        "torv3",
        "/MagicBean:6.2.0/",
        {
          country: null,
          city: null,
          lat: null,
          lon: null,
          asn: null,
          asn_org: null,
        },
      ),
    ],
    ghosts: [
      {
        host: "198.51.100.9",
        port: 8233,
        network: "ipv4",
        tor_exit: false,
        country: "US",
        lat: 40.7,
        lon: -74,
        last_error: "connect ETIMEDOUT",
        last_attempt: NOW - 300,
        last_reachable: null,
        last_full: null,
      },
    ],
    links: [{ from_host: "203.0.113.7", from_port: 8233, to_host: "198.51.100.9", to_port: 8233 }],
    crawls: [
      { started_at: NOW - 900, finished_at: NOW - 600, attempted: 4, reachable: 3, new_nodes: 0 },
    ],
    crawlsTotal: 1,
    firstCrawlStartedAt: NOW - 900,
    // Fields the `nu7-readiness` branch adds; harmless here, required there.
    recentBlocks: [],
    releaseDays: [],
    hostingDays: [],
    countryDays: [],
  } as NetmapSnapshot;
}

const reader: NetmapReader = { read: async () => snapshot(), close: async () => {} };
const HOSTS = ["203.0.113.7", "2001:db8::17", "198.51.100.9", ".onion"];

describe("/v1/nodes*", () => {
  it("never carries an address, on any route", async () => {
    const app = v1NodesRoutes(reader);
    for (const path of [
      "/v1/nodes",
      "/v1/nodes/list",
      "/v1/nodes/geography",
      "/v1/nodes/concentration",
      "/v1/nodes/history",
    ]) {
      const res = await app.request(path);
      expect(res.status, path).toBe(200);
      const text = await res.text();
      for (const host of HOSTS) expect(text, `${path} leaked ${host}`).not.toContain(host);
    }
  });

  it("history folds each day's countries on its own, so a published day never changes", async () => {
    const day1 = [
      { day: "2026-11-01", country: "Brazil", nodes: 3 },
      { day: "2026-11-01", country: "Ukraine", nodes: 3 },
      { day: "2026-11-01", country: "Qatar", nodes: 1 },
    ];
    const day2 = [
      { day: "2026-11-02", country: "Brazil", nodes: 2 },
      { day: "2026-11-02", country: "Ukraine", nodes: 9 },
    ];
    const history = async (countryDays: typeof day1) => {
      const app = v1NodesRoutes({
        read: async () => ({ ...snapshot(), countryDays }),
        close: async () => {},
      });
      const body = (await (await app.request("/v1/nodes/history")).json()) as {
        data: {
          countries: {
            days: {
              answering: number;
              countries: { country: string; nodes: number }[];
              other: { nodes: number; countries: number };
              unplaced: number;
            }[];
          };
        };
      };
      return body.data.countries.days;
    };
    const before = await history(day1);
    const after = await history([...day1, ...day2]);
    // The first day reads the same before and after the second is recorded.
    expect(after[0]).toEqual(before[0]);
    expect(before[0]!.countries.map((c) => c.country)).toEqual(["Brazil", "Ukraine"]);
    // Brazil falls to two: in that day's other, never named.
    expect(after[1]!.countries).toEqual([{ country: "Ukraine", nodes: 9 }]);
    expect(after[1]!.other).toEqual({ nodes: 2, countries: 1 });
    for (const d of after) {
      expect(d.countries.reduce((s, c) => s + c.nodes, 0) + d.other.nodes + d.unplaced).toBe(
        d.answering,
      );
    }
  });

  it("history folds a network under three nodes and keeps every record's true length", async () => {
    const app = v1NodesRoutes({
      read: async () => ({
        ...snapshot(),
        releaseDays: [
          {
            day: "2026-11-01",
            user_agent: "/Zebra:6.4.2/",
            protocol_version: 170190,
            nodes: 3,
            behind_tip: 0,
            tip_unknown: 0,
          },
          {
            day: "2026-11-01",
            user_agent: "/Zebra:6.4.1/",
            protocol_version: 170190,
            nodes: 2,
            behind_tip: 0,
            tip_unknown: 0,
          },
        ],
        hostingDays: [
          { day: "2026-11-01", asn: 24940, org: "Hetzner Online GmbH", nodes: 3 },
          { day: "2026-11-01", asn: 16276, org: "OVH SAS", nodes: 2 },
        ],
        countryDays: [
          { day: "2026-11-01", country: "Germany", nodes: 4 },
          { day: "2026-11-01", country: "Norway", nodes: 2 },
          { day: "2026-11-01", country: null, nodes: 1 },
        ],
      }),
      close: async () => {},
    });
    const res = await app.request("/v1/nodes/history");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: {
        software: {
          daysRecorded: number;
          days: { releases: { release: string; nodes: number }[] }[];
        };
        hosting: { minNodes: number; days: { networkOperators: unknown[]; other: unknown }[] };
        countries: { recordingSince: string; minNodes: number; days: unknown[] };
      };
    };
    expect(body.data.software.daysRecorded).toBe(1);
    // Patch releases merge into one release line.
    expect(body.data.software.days[0]!.releases).toEqual([
      { client: "Zebra", release: "6.4", nodes: 5 },
    ]);
    expect(body.data.hosting.days[0]!.networkOperators).toEqual([
      { asn: 24940, networkOperator: "Hetzner Online GmbH", nodes: 3 },
    ]);
    expect(body.data.hosting.days[0]!.other).toEqual({ nodes: 2, networkOperators: 1 });
    expect(JSON.stringify(body)).not.toContain("OVH");
    // A country under three that day is counted in other and never named; the unplaced node is
    // counted, never dropped and never given a country.
    expect(body.data.countries.recordingSince).toBe("2026-11-01");
    expect(body.data.countries.minNodes).toBe(3);
    expect(body.data.countries).not.toHaveProperty("named");
    expect(body.data.countries.days).toEqual([
      {
        day: "2026-11-01",
        answering: 7,
        countries: [{ country: "Germany", nodes: 4 }],
        other: { nodes: 2, countries: 1 },
        unplaced: 1,
      },
    ]);
    expect(JSON.stringify(body)).not.toContain("Norway");
    expect((await app.request("/v1/nodes/history?window=30d")).status).toBe(400);
  });

  it("withholds the figures that measure our crawler rather than the nodes", async () => {
    const app = v1NodesRoutes(reader);
    const text = [
      await (await app.request("/v1/nodes")).text(),
      await (await app.request("/v1/nodes/concentration")).text(),
      await (await app.request("/v1/nodes/geography")).text(),
    ].join("\n");
    // Per-client answer rates, "answered every crawl", uptime and the latency histogram mostly
    // measure our own crawler, so they are withheld from the public surface.
    for (const key of ["answerRate", "answeredEveryCrawl", "uptime", "latency", "medianPingMs"]) {
      expect(text, key).not.toContain(key);
    }
  });

  it("states counts as a lower bound, with the counts the page shows", async () => {
    const body = await (await v1NodesRoutes(reader).request("/v1/nodes")).json();
    expect(body.coverage.status).toBe("floor");
    expect(body.data.answering).toBe(3);
    expect(body.data.ipv6.answering).toBe(1);
    expect(body.data.clients.length).toBeGreaterThan(0);
  });

  describe("releases on /v1/nodes", () => {
    const TIP = 3_505_000;
    const summary = async (over: object) =>
      (
        await v1NodesRoutes({
          read: async () => Object.assign(snapshot(), { crawlsTotal: 2 }, over),
          close: async () => {},
        }).request("/v1/nodes")
      ).json();
    /** One release run by three nodes: level with us, far behind, and one that gave no height. */
    const zebras = () => {
      const [node] = snapshot().live;
      return [TIP, TIP - 5_000, null].map((best_height, i) => ({
        ...node!,
        host: `203.0.113.${i + 1}`,
        best_height,
      }));
    };
    const recentBlocks = [{ height: TIP, receivedAt: NOW - 600 }];

    it("counts each release's nodes behind the tip, apart from those it cannot tell", async () => {
      const body = await summary({ live: zebras(), recentBlocks });
      const { data, unknowns } = body;
      expect(shapeOf(documentedExample("/v1/nodes"))).toEqual(shapeOf(body));
      expect(data.releases).toEqual({
        basis: "floor",
        behindTipBlocks: expect.any(Number),
        minNodes: 3,
        groups: [
          {
            client: "Zebra",
            version: "2.5.0",
            protocolVersion: 170_140,
            nodes: 3,
            behindTip: 1,
            tipUnknown: 1,
          },
        ],
      });
      expect(data.releases.behindTipBlocks).toBeGreaterThan(0);
      expect(unknowns).toEqual({});
    });

    it("states no lag and no threshold when no block is held to measure against", async () => {
      const { data, unknowns } = await summary({ live: zebras(), recentBlocks: [] });
      expect(data.releases.groups[0]).toMatchObject({ nodes: 3, behindTip: 0, tipUnknown: 3 });
      expect(data.releases.behindTipBlocks).toBeNull();
      expect(unknowns).toEqual({ "data.releases.behindTipBlocks": "unmeasured" });
    });

    it("gives the reason for a version a node did not declare", async () => {
      const [node] = snapshot().live;
      const { data, unknowns } = await summary({
        live: Array.from({ length: 3 }, (_, i) => ({
          ...node!,
          host: `203.0.113.${i + 1}`,
          user_agent: null,
          protocol_version: null,
        })),
        recentBlocks,
      });
      expect(data.releases.groups[0]).toMatchObject({ version: null, protocolVersion: null });
      expect(unknowns).toEqual({
        "data.releases.groups.0.version": "nonexistent",
        "data.releases.groups.0.protocolVersion": "nonexistent",
      });
    });

    it("gives no lag for a release under three nodes, which would be one node's", async () => {
      const { data, unknowns, notes } = await summary({ live: zebras().slice(1), recentBlocks });
      expect(data.releases.groups).toEqual([
        {
          client: "Zebra",
          version: "2.5.0",
          protocolVersion: 170_140,
          nodes: 2,
          behindTip: null,
          tipUnknown: null,
        },
      ]);
      expect(unknowns).toEqual({
        "data.releases.groups.0.behindTip": "omitted",
        "data.releases.groups.0.tipUnknown": "omitted",
      });
      expect(notes.join(" ")).toMatch(/fewer than minNodes nodes.*single node/);
    });

    it("says a single crawl has no interval", async () => {
      const { data, unknowns } = await summary({ live: zebras(), crawlsTotal: 1, recentBlocks });
      expect(data.crawls.intervalSeconds).toBeNull();
      expect(unknowns).toEqual({ "data.crawls.intervalSeconds": "nonexistent" });
    });

    it("leaves every other count answering when the releases cannot be worked out", async () => {
      const broken = Object.defineProperty(snapshot(), "releaseDays", {
        get: () => {
          throw new Error("no daily record");
        },
      });
      const res = await v1NodesRoutes({
        read: async () => broken,
        close: async () => {},
      }).request("/v1/nodes");
      const body = await res.json();
      expect(res.status).toBe(200);
      expect(body.data.answering).toBe(3);
      expect(body.data.releases).toBeNull();
      expect(body.unknowns["data.releases"]).toBe("unmeasured");
    });
  });

  it("lists nodes with what each figure counts, and is strict about its filters", async () => {
    const app = v1NodesRoutes(reader);
    const list = await (await app.request("/v1/nodes/list?limit=2")).json();
    expect(list.items).toHaveLength(2);
    expect(list.items[0].crawlsAnswered).toEqual({ answered: 10, attempted: 40 });
    expect(list.nextCursor).not.toBeNull();
    // No total on a keyset page: the summary carries the counts.
    expect(list).not.toHaveProperty("total");
    const next = await (
      await app.request(`/v1/nodes/list?limit=2&cursor=${list.nextCursor}`)
    ).json();
    expect(next.items).toHaveLength(1);
    expect((await app.request("/v1/nodes/list?asn=hetzner")).status).toBe(400);
    expect((await app.request("/v1/nodes/list?client=%3Cscript%3E")).status).toBe(400);
    // A well-formed client nobody runs is an honest empty page, not an error.
    const none = await (await app.request("/v1/nodes/list?client=NoSuchClient")).json();
    expect(none.items).toEqual([]);
    expect((await app.request("/v1/nodes?x=1")).status).toBe(400);
  });

  it("answers 503 when the snapshot cannot be read, never an empty network", async () => {
    const broken: NetmapReader = {
      read: async () => {
        throw new Error("relation net_node does not exist");
      },
      close: async () => {},
    };
    const res = await v1NodesRoutes(broken).request("/v1/nodes");
    expect(res.status).toBe(503);
  });
});

describe(V1_MINING_PATH, () => {
  it("states the rate in solutions per second with its basis, and memoises the node reads", async () => {
    let reads = 0;
    const app = v1MiningRoutes({
      chain: {
        getChainFacts: async () => (reads++, { height: 3_505_000, bestBlockHash: "00ab" }),
        getDifficultyByHash: async () => 250_000_000,
        getNetworkSolps: async () => 23_000_000_000,
        getBlockSubsidy: async () => ({ miner: 1.25 }),
      },
      pool: null,
      price: null,
    });
    const body = await (await app.request(V1_MINING_PATH)).json();
    expect(body.data.networkSolutionRate).toEqual({ solPerSecond: 23_000_000_000, basis: "node" });
    expect(body.data.minerSubsidy).toEqual({ zat: 125_000_000, zec: "1.25000000" });
    expect(body.data.priceUsd).toBeNull();
    expect(body.unknowns["data.priceUsd"]).toBe("unmeasured");
    await app.request(V1_MINING_PATH);
    expect(reads).toBe(1);
  });
});

describe("/v1/addresses/{address}/balance", () => {
  const TIP = 3_430_000;
  const block = (height: number) => ({
    height,
    hash: `h${height}`,
    timestamp: NOW - (TIP - height) * 75,
    tip: TIP,
  });
  function routes(balance: PastBalance, at: PastBlock | null = block(3_000_000)) {
    const calls = { reads: 0, times: [] as number[] };
    const app = v1AddressWindowRoutes({
      pool: {} as Pool,
      now: () => NOW * 1000,
      balance: async () => (calls.reads++, balance),
      blocks: {
        atTime: async (_pool, ts) => (calls.times.push(ts), at),
        atHeight: async (_pool, h) => (h > TIP ? null : block(h)),
      },
    });
    const get = async (query: string, address = T_ADDR) => {
      const res = await app.request(`/v1/addresses/${address}/balance${query}`);
      return {
        status: res.status,
        cache: res.headers.get("cache-control"),
        body: await res.json(),
      };
    };
    return { get, calls };
  }
  const HELD: PastBalance = {
    status: "measured",
    balanceZat: 150_000_000,
    lastChangeHeight: 2_999_000,
  };

  it("reads a day as its end, names the block, and keeps a settled answer", async () => {
    const { get, calls } = routes(HELD);
    const { body, cache } = await get("?at=2021-01-01");
    expect(calls.times).toEqual([Date.UTC(2021, 0, 2) / 1000 - 1]);
    expect(body.block).toEqual({
      height: 3_000_000,
      hash: "h3000000",
      timestamp: expect.any(Number),
    });
    expect(body.data).toEqual({
      balance: { zat: 150_000_000, zec: "1.50000000" },
      lastChangeHeight: 2_999_000,
    });
    expect(body.coverage).toEqual({ status: "complete", notes: [] });
    expect(cache).toContain("max-age=3600");
    await get("?height=3000000");
    expect(calls.reads).toBe(1);
  });

  it("tells an address nobody had used from a balance it cannot state", async () => {
    const unused = await routes({ status: "measured", balanceZat: 0, lastChangeHeight: null }).get(
      "?height=10",
    );
    expect(unused.body.data.balance.zat).toBe(0);
    expect(unused.body.unknowns).toEqual({ "data.lastChangeHeight": "nonexistent" });

    const refused = await routes({ status: "unmeasured" }).get("?height=10");
    expect(refused.body.data).toEqual({ balance: null, lastChangeHeight: null });
    expect(refused.body.unknowns["data.balance"]).toBe("unmeasured");
    expect(refused.body.coverage.status).toBe("partial");
    expect(refused.cache).not.toContain("max-age=3600");
  });

  it("says today is not over, and holds a block near the tip only briefly", async () => {
    const today = new Date(NOW * 1000).toISOString().slice(0, 10);
    const { body, cache } = await routes(HELD, block(TIP)).get(`?at=${today}`);
    expect(body.coverage.notes[0]).toMatch(/not over/);
    expect(cache).toContain("max-age=300");
    expect((await routes(HELD).get(`?height=${TIP - 5}`)).cache).toContain("max-age=300");
  });

  it("says a past moment beyond the newest block we hold is not settled", async () => {
    // The follower is behind: the moment is over, and blocks before it may still arrive.
    const at = NOW - 60;
    const behind = { ...block(TIP), timestamp: NOW - 3_600 };
    const { body, cache } = await routes(HELD, behind).get(`?at=${at}`);
    expect(body.coverage.status).toBe("partial");
    expect(body.coverage.notes[0]).toMatch(/No block we hold is stamped after/);
    expect(cache).toContain("max-age=300");
    // The same block with one above it is the answer.
    expect((await routes(HELD, block(TIP - 1)).get(`?at=${at}`)).body.coverage.notes).toEqual([]);
  });

  it("reads again soon a balance it could not state", async () => {
    let clock = NOW * 1000;
    let reads = 0;
    const app = v1AddressWindowRoutes({
      pool: {} as Pool,
      now: () => clock,
      balance: async () => (reads++, reads === 1 ? { status: "unmeasured" } : HELD),
      blocks: { atTime: async () => null, atHeight: async () => block(3_000_000) },
    });
    const get = async () =>
      (await app.request(`/v1/addresses/${T_ADDR}/balance?height=3000000`)).json();
    expect((await get()).data.balance).toBeNull();
    clock += 11 * 60_000;
    expect((await get()).data.balance).not.toBeNull();
    clock += 60 * 60_000;
    await get();
    expect(reads).toBe(2);
  });

  it("refuses what it cannot place", async () => {
    const { get, calls } = routes(HELD, null);
    for (const q of ["", "?at=2021-01-01&height=5", "?at=nonsense", "?at=2999-01-01"]) {
      expect((await get(q)).status, q).toBe(400);
    }
    expect((await get("?at=2010-01-01")).body.error.message).toMatch(/before the first block/);
    expect((await get("?height=99999999")).status).toBe(400);
    expect((await get("?height=-1")).status).toBe(400);
    expect((await get("?at=2021-01-01", "garbage")).status).toBe(400);
    expect(calls.reads).toBe(0);
  });
});

describe("/v1/addresses/{address}/activity and /extremes", () => {
  const window: AddressActivityWindow = {
    address: T_ADDR,
    fromHeight: 3_400_000,
    toHeight: 3_430_000,
    txCount: 12,
    receivedZat: 500_000_000,
    sentZat: 200_000_000,
    netZat: 300_000_000,
    firstHeight: 3_400_100,
    lastHeight: 3_429_000,
    complete: false,
    coversFromHeight: 3_410_000,
    lifetimeTxCount: 900,
  };
  const ext: AddressValueExtremes = {
    address: T_ADDR,
    txCount: 900,
    considered: 900,
    complete: true,
    fromHeight: 1_000_000,
    largestReceived: {
      netChangeZat: 5e9,
      count: 1,
      txid: "aa".repeat(32),
      blockHeight: 2_000_000,
      publicValueZat: 6e9,
    },
    largestSent: {
      netChangeZat: -1e9,
      count: 2,
      txid: null,
      blockHeight: null,
      publicValueZat: null,
    },
  };

  function routes() {
    const calls = { activity: 0, extremes: 0 };
    const app = v1AddressWindowRoutes({
      pool: {} as Pool,
      now: () => NOW * 1000,
      activity: async () => (calls.activity++, window),
      extremes: async () => (calls.extremes++, ext),
    });
    return { app, calls };
  }

  it("says when the walk's cap bit, and caches a closed window", async () => {
    const { app, calls } = routes();
    const path = `/v1/addresses/${T_ADDR}/activity?from=2026-07-01&to=2026-08-01`;
    const body = await (await app.request(path)).json();
    expect(body.coverage.status).toBe("partial");
    expect(body.coverage.notes[0]).toMatch(/3410000/);
    expect(body.data.net).toEqual({ zat: 300_000_000, zec: "3.00000000" });
    expect(body.data.lifetimeTransactions).toBe(900);
    await app.request(path);
    expect(calls.activity).toBe(1);
  });

  it("refuses a shielded address by name, and requires both ends of the window", async () => {
    const { app } = routes();
    const shielded = await app.request(
      "/v1/addresses/zs1z7rejlpsa98s2rrrfkwmaxu53e4ue0ulcrw0h4x5g8jl04tak0d3mm47vdtahatqrlkngh9sly/activity?from=2026-07-01&to=2026-08-01",
    );
    expect(shielded.status).toBe(400);
    expect((await shielded.json()).error.message).toMatch(/encrypted on-chain/);
    expect((await app.request(`/v1/addresses/${T_ADDR}/activity?from=2026-07-01`)).status).toBe(
      400,
    );
    expect((await app.request("/v1/addresses/garbage/extremes")).status).toBe(400);
  });

  /**
   * An emptied address read before the all-address count has caught up has no lifetime count. That
   * is our gap, not an absence of history, so the reason is `unmeasured`, never `nonexistent`.
   */
  it("labels a missing lifetime count unmeasured on both routes, never nonexistent", async () => {
    const app = v1AddressWindowRoutes({
      pool: {} as Pool,
      now: () => NOW * 1000,
      activity: async () => ({ ...window, lifetimeTxCount: null }),
      extremes: async () => ({ ...ext, txCount: null }),
    });
    const activity = await (
      await app.request(`/v1/addresses/${T_ADDR}/activity?from=2026-07-01&to=2026-08-01`)
    ).json();
    expect(activity.data.lifetimeTransactions).toBeNull();
    expect(activity.unknowns["data.lifetimeTransactions"]).toBe("unmeasured");
    const extremes = await (await app.request(`/v1/addresses/${T_ADDR}/extremes`)).json();
    expect(extremes.data.lifetimeTransactions).toBeNull();
    expect(extremes.unknowns["data.lifetimeTransactions"]).toBe("unmeasured");
  });

  it("names an extreme only when it is unique", async () => {
    const { app } = routes();
    const body = await (await app.request(`/v1/addresses/${T_ADDR}/extremes`)).json();
    expect(body.data.largestReceived.txid).toBe("aa".repeat(32));
    expect(body.data.largestSent.ties).toBe(2);
    expect(body.data.largestSent.txid).toBeNull();
    expect(body.coverage.status).toBe("complete");
  });
});
