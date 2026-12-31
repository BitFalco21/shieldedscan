// @vitest-environment node
import { request, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Clients } from "../stream/clients";
import { SseConnection } from "../stream/connection";
import { channelSet, EventLog, KEEP_EVENTS } from "../stream/event-log";
import { Feed } from "../stream/feed";
import { createStreamServer } from "../stream/http";
import { Movements } from "../stream/movements";
import { V1_STREAM_LIMITS } from "../v1/descriptor";
import { chain, pendingRow, watchSpan } from "./support/stream-chain";

/** The stream at the HTTP boundary, over real sockets. */

const T = 1_798_000_000;
const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  vi.restoreAllMocks();
});

async function serve({ ready = true } = {}) {
  let now = T;
  let stopping = false;
  let behind = 0;
  const log = new EventLog("run");
  const feed = new Feed(log, T);
  const clients = new Clients(log, new Movements());
  if (ready) {
    feed.onBlocks({ blocks: chain(100, "aaa"), nodeTip: null }, T);
    feed.onPending({ span: watchSpan(), rows: [] }, T);
  }
  const server = createStreamServer({
    log,
    feed,
    clients,
    now: () => now,
    stopping: () => stopping,
    late: () => ({ addresses: 0, mined: behind, payments: 0 }),
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  closers.push(() => {
    server.closeAllConnections();
    server.close();
  });

  function ask(path: string, headers: Record<string, string> = {}, method = "GET") {
    return new Promise<IncomingMessage>((resolve, reject) => {
      const req = request(
        { port, host: "127.0.0.1", path, headers, method, agent: false },
        resolve,
      );
      req.on("error", reject);
      req.end();
      closers.push(() => req.destroy());
    });
  }

  /** An open stream whose text so far can be waited on. */
  async function open(path = "/v1/stream", headers: Record<string, string> = {}) {
    const res = await ask(path, headers);
    let text = "";
    let ended = false;
    res.setEncoding("utf8");
    res.on("data", (chunk: string) => (text += chunk));
    res.on("close", () => (ended = true));
    res.on("error", () => undefined);
    return {
      res,
      text: () => text,
      until: (part: string | RegExp) =>
        vi.waitFor(() => expect(text).toMatch(typeof part === "string" ? new RegExp(part) : part)),
      closed: () => vi.waitFor(() => expect(ended).toBe(true), 3_000),
      event: (type: string) =>
        JSON.parse(new RegExp(`event: ${type}\ndata: (.+)`).exec(text)![1]!) as Record<
          string,
          unknown
        >,
    };
  }

  const block = (forks: string) => {
    feed.onBlocks({ blocks: chain(100, forks), nodeTip: null }, now);
    clients.sendAll();
  };
  const transaction = (n: number) => {
    feed.onPending({ span: watchSpan({ lastPollAt: now }), rows: [pendingRow(n)] }, now);
    clients.sendAll();
  };
  return {
    log,
    feed,
    clients,
    ask,
    open,
    block,
    transaction,
    at: (t: number) => (now = t),
    stop: () => (stopping = true),
    fallBehind: (seconds: number) => (behind = seconds),
  };
}

const body = async (res: IncomingMessage) => {
  let text = "";
  for await (const chunk of res) text += chunk;
  return JSON.parse(text) as { error: { code: string; message: string }; asOf: number };
};

describe("the answer", () => {
  it("is an event stream no cache keeps and no proxy compresses, readable from any page", async () => {
    const { res } = await (await serve()).open();
    expect(res.statusCode).toBe(200);
    expect(res.headers).toMatchObject({
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "access-control-allow-origin": "*",
    });
  });

  it("answers HEAD and OPTIONS at once, without taking a place", async () => {
    const s = await serve();
    const head = await s.ask("/v1/stream", {}, "HEAD");
    expect(head.statusCode).toBe(200);
    expect(head.headers["content-type"]).toMatch(/event-stream/);
    const options = await s.ask("/v1/stream", {}, "OPTIONS");
    expect(options.statusCode).toBe(204);
    expect(options.headers["access-control-allow-headers"]).toContain("Last-Event-ID");
    expect(s.clients.size).toBe(0);
  });

  it("refuses a parameter or a channel it does not know, and never widens the question", async () => {
    const s = await serve();
    for (const [query, code] of [
      ["channels=block", "invalid_parameter"],
      ["channels=", "invalid_parameter"],
      ["channels=blocks,", "invalid_parameter"],
      ["channels=blocks&channels=mempool", "invalid_parameter"],
      ["channel=blocks", "unknown_parameter"],
      ["format=csv", "unknown_parameter"],
    ] as const) {
      const res = await s.ask(`/v1/stream?${query}`);
      expect(res.statusCode, query).toBe(400);
      expect(res.headers["access-control-allow-origin"], query).toBe("*");
      expect((await body(res)).error.code, query).toBe(code);
    }
    expect((await s.ask("/v1/stream/")).statusCode).toBe(404);
    expect((await s.ask("/v1/stream", {}, "POST")).statusCode).toBe(405);
  });

  it("greets nobody before it has read both channels", async () => {
    const res = await (await serve({ ready: false })).ask("/v1/stream");
    expect(res.statusCode).toBe(503);
    expect(res.headers["retry-after"]).toBe("5");
  });
});

describe("a connection", () => {
  it("starts with hello and goes on with what happens", async () => {
    const s = await serve();
    const c = await s.open();
    s.block("aabb");
    s.transaction(1);
    await c.until(/event: transaction\ndata: .+\n\n/);
    expect(c.text().match(/^event: .+$/gm)).toEqual([
      "event: hello",
      "event: reorg",
      "event: block",
      "event: block",
      "event: transaction",
    ]);
    expect(c.text()).toMatch(/^retry: \d+\n\nid: run-bm-0\nevent: hello\n/);
    expect(c.event("hello")).toMatchObject({
      resumed: false,
      asOf: T,
      channels: { blocks: { vouched: true }, mempool: { vouched: true } },
    });
    expect((c.event("hello").blocks as unknown[])[0]).toEqual({ height: 102, hash: "102-a" });
  });

  it("hears only the channel it asked for", async () => {
    const s = await serve();
    const c = await s.open("/v1/stream?channels=mempool");
    s.block("aabb");
    s.transaction(1);
    await c.until("event: transaction");
    expect(c.text()).not.toMatch(/event: (block|reorg)/);
    expect(c.event("hello").blocks).toBeUndefined();
  });

  it("gets a heartbeat with the current id, once it has every event", async () => {
    const s = await serve();
    const c = await s.open();
    s.block("aaab");
    s.clients.heartbeat((set) => s.feed.heartbeat(set.channels, T));
    await c.until("event: heartbeat");
    expect(c.text()).toMatch(/id: run-bm-1\nevent: heartbeat/);
    expect(c.event("heartbeat")).toMatchObject({ tip: { height: 103, hash: "103-b" } });

    // An event not handed over yet goes first: the heartbeat's id says that it was.
    s.log.append("blocks", "test", {}, chain(100, "aaa"), T);
    s.clients.heartbeat((set) => s.feed.heartbeat(set.channels, T));
    await c.until(/event: test[^]+event: heartbeat/);
    expect(c.text()).toMatch(/id: run-bm-2\nevent: heartbeat/);
  });
});

describe("coming back", () => {
  it("continues after the last id, with hello first and at the old place", async () => {
    const s = await serve();
    s.block("aaaa");
    s.block("aaaaa");
    const c = await s.open("/v1/stream", { "Last-Event-ID": "run-bm-1" });
    await c.until(/id: run-bm-2\nevent: block/);
    expect(c.text()).toMatch(/id: run-bm-1\nevent: hello/);
    expect(c.event("hello")).toMatchObject({ resumed: true, blocks: { 0: { height: 103 } } });
    expect(c.text()).not.toContain("event: reset");
  });

  it("believes the header over the address, which a browser never updates", async () => {
    const s = await serve();
    s.block("aaaa");
    s.block("aaaaa");
    const path = "/v1/stream?lastEventId=run-bm-0";
    const both = await s.open(path, { "Last-Event-ID": "run-bm-2" });
    await both.until("event: hello");
    expect(both.text()).toMatch(/id: run-bm-2\nevent: hello/);
    const only = await s.open(path);
    await only.until(/id: run-bm-1\nevent: block/);
  });

  it("is told when it cannot, and gets no new id before it has been told", async () => {
    const s = await serve();
    for (const [id, reason] of [
      ["old-bm-3", "id-not-kept"],
      ["run-b-0", "other-channels"],
      ["nonsense", "id-not-kept"],
    ]) {
      const c = await s.open("/v1/stream", { "Last-Event-ID": id! });
      await c.until("event: reset");
      expect(c.event("reset")).toEqual({ reason });
      expect(c.event("hello").resumed).toBe(false);
      const beforeReset = c.text().slice(0, c.text().indexOf("event: reset"));
      expect(beforeReset.slice(0, beforeReset.lastIndexOf("id: "))).not.toContain("id: ");
      c.res.destroy();
    }
  });
});

describe("the places", () => {
  const { perIp, perIpv6Network, allOverTor, allCallers } = V1_STREAM_LIMITS.openAtOnce;
  const from = (address: string) => ({ "X-Forwarded-For": address });

  it("go to the newest connections of an address, and its oldest is ended", async () => {
    const s = await serve();
    const other = await s.open("/v1/stream", from("203.0.113.8"));
    const mine = [];
    for (let i = 0; i < perIp; i += 1) mine.push(await s.open("/v1/stream", from("203.0.113.7")));
    expect(s.clients.size).toBe(perIp + 1);
    // The proxy adds the real address last; one written by the caller chooses nothing.
    const newest = await s.open("/v1/stream", from("198.51.100.9, 203.0.113.7"));
    expect(newest.res.statusCode).toBe(200);
    expect(s.clients.size).toBe(perIp + 1);
    await mine[0]!.closed();
    // Told to wait: back at once, it would push out the next one, which would do the same.
    const waits = [...mine[0]!.text().matchAll(/^retry: (\d+)$/gm)].map((m) => Number(m[1]));
    expect(waits.at(-1)).toBeGreaterThanOrEqual(60_000);

    s.block("aaaa");
    for (const open of [other, newest, ...mine.slice(1)]) await open.until("event: block");
  });

  it("are free again at once, though a vanished client never closes its connection", async () => {
    const s = await serve();
    const gone = await s.open("/v1/stream", from("203.0.113.7"));
    gone.res.pause();
    for (let i = 0; i < perIp * 3; i += 1) {
      const res = (await s.open("/v1/stream", from("203.0.113.7"))).res;
      expect(res.statusCode).toBe(200);
      expect(s.clients.size).toBeLessThanOrEqual(perIp);
    }
  });

  it("are not counted twice while an ended connection has yet to close", async () => {
    const { clients } = await serve();
    // As a vanished client looks from here: it takes nothing and never says that it closed.
    const connect = () => {
      const res = { on: vi.fn(), once: vi.fn(), write: vi.fn(), end: vi.fn(), destroy: vi.fn() };
      const blocks = channelSet(["blocks"]);
      const connection = new SseConnection(res as unknown as ServerResponse);
      clients.add(connection, "203.0.113.7", blocks, 0, true, T);
      return res;
    };
    const vanished = Array.from({ length: perIp + 3 }, connect);
    expect(clients.size).toBe(perIp);
    expect(vanished.map((res) => res.end.mock.calls.length)).toEqual([
      ...Array<number>(3).fill(1),
      ...Array<number>(perIp).fill(0),
    ]);
  });

  it("are given back when a connection closes", async () => {
    const s = await serve();
    const first = await s.open("/v1/stream", from("203.0.113.7"));
    const second = await s.open("/v1/stream", from("203.0.113.7"));
    first.res.destroy();
    await vi.waitFor(() => expect(s.clients.size).toBe(1));
    second.res.destroy();
    await vi.waitFor(() => expect(s.clients.size).toBe(0));
  });

  it("are limited for a whole IPv6 /48 as well, and for no other", async () => {
    const s = await serve();
    const other = await s.open("/v1/stream", from("2001:db8:2::1"));
    const first = await s.open("/v1/stream", from("2001:db8:1::1"));
    for (let i = 1; i <= perIpv6Network; i += 1) {
      await s.open("/v1/stream", from(`2001:db8:1:${i.toString(16)}::1`));
    }
    await first.closed();
    expect(s.clients.size).toBe(perIpv6Network + 1);
    s.block("aaaa");
    await other.until("event: block");
  });

  it("are taken, in a full /48, from the address that holds the most", async () => {
    const s = await serve();
    const single = await s.open("/v1/stream", from("2001:db8:1:1::1"));
    const greedy = [];
    for (let i = 0; i < perIpv6Network - 1; i += 1) {
      const network = (2 + Math.floor(i / perIp)).toString(16);
      greedy.push(await s.open("/v1/stream", from(`2001:db8:1:${network}::1`)));
    }
    await s.open("/v1/stream", from("2001:db8:1:ff::1"));
    await greedy[0]!.closed();
    expect(s.clients.size).toBe(perIpv6Network);
    s.block("aaaa");
    await single.until("event: block");
  });

  it("forget an address with its last connection", async () => {
    const s = await serve();
    const c = await s.open("/v1/stream", from("203.0.113.7"));
    expect(s.clients.addresses).toBe(1);
    c.res.destroy();
    await vi.waitFor(() => expect(s.clients.addresses).toBe(0));
  });

  it("count one IPv6 network as one address, and each Tor circuit as itself", async () => {
    const s = await serve();
    for (let i = 0; i < perIp; i += 1) await s.open("/v1/stream", from(`2001:db8:1:2::${i + 1}`));
    await s.open("/v1/stream", from("2001:db8:1:2:ffff::1"));
    expect(s.clients.size).toBe(perIp);
    for (let i = 0; i < allOverTor; i += 1) {
      await s.open("/v1/stream", from(`fc00:dead:beef:4dad::${i.toString(16)}`));
    }
    const full = await s.ask("/v1/stream", from("fc00:dead:beef:4dad::ffff"));
    expect(full.statusCode).toBe(503);
    expect(full.headers["retry-after"]).toBe("60");
    // Tor's share is full; everyone else still gets in.
    expect((await s.open("/v1/stream", from("203.0.113.7"))).res.statusCode).toBe(200);
  });

  it("are full at a fixed number for everyone", async () => {
    const s = await serve();
    vi.spyOn(s.clients, "size", "get").mockReturnValue(allCallers);
    expect((await s.ask("/v1/stream")).statusCode).toBe(503);
  });

  it("can be swapped by an address at its own limit even when every place is taken", async () => {
    const s = await serve();
    for (let i = 0; i < perIp; i += 1) await s.open("/v1/stream", from("203.0.113.7"));
    vi.spyOn(s.clients, "size", "get").mockReturnValue(allCallers);
    expect((await s.ask("/v1/stream", from("203.0.113.7"))).statusCode).toBe(200);
    expect((await s.ask("/v1/stream", from("203.0.113.8"))).statusCode).toBe(503);
  });

  it("never write an address to a log", async () => {
    const spies = (["log", "error", "warn", "info"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    const s = await serve();
    for (let i = 0; i <= perIp; i += 1) await s.open("/v1/stream", from("203.0.113.7"));
    await s.ask("/v1/stream?x=1", from("203.0.113.7"));
    expect(JSON.stringify(spies.map((spy) => spy.mock.calls))).not.toContain("203.0.113.7");
  });
});

describe("a client that stops reading", () => {
  it("is cut once what it missed is no longer kept, while the others hear everything", async () => {
    const s = await serve();
    const frozen = await s.open();
    frozen.res.pause();
    const reading = await s.open();
    const filler = "x".repeat(2_000);
    for (let n = 1; n <= KEEP_EVENTS * 2; n += 1) {
      s.log.append("blocks", "test", { n, filler }, chain(100, "a"), T);
      if (n % 500 === 0) {
        s.clients.sendAll();
        await reading.until(new RegExp(`"n":${n},`));
      }
    }
    await vi.waitFor(() => expect(s.clients.size).toBe(1), 3_000);
    expect(reading.text().match(/^event: test$/gm)).toHaveLength(KEEP_EVENTS * 2);
  }, 60_000);
});

describe("the end of a connection", () => {
  it("comes after about an hour, with a word on when to come back", async () => {
    const s = await serve();
    const c = await s.open();
    await c.until("event: hello");
    s.clients.endExpired(T + 54 * 60);
    expect(s.clients.size).toBe(1);
    s.clients.endExpired(T + 66 * 60);
    await c.closed();
    expect(c.text()).toMatch(/\n\nretry: \d+\n\n$/);
  });

  it("comes for all at once at a stop, and nobody new is let in", async () => {
    const s = await serve();
    const c = await s.open();
    await c.until("event: hello");
    s.stop();
    s.clients.endAll();
    await c.closed();
    expect(s.clients.size).toBe(0);
    expect((await s.ask("/v1/stream")).statusCode).toBe(503);
  });
});

describe("the health check", () => {
  it("passes only while both channels are being read, and shows counts alone", async () => {
    const s = await serve();
    await s.open("/v1/stream", { "X-Forwarded-For": "203.0.113.7" });
    const healthy = await s.ask("/health");
    expect(healthy.statusCode).toBe(200);
    expect(await body(healthy)).toEqual({
      ok: true,
      connections: 1,
      eventsKept: 0,
      lateSec: { addresses: 0, mined: 0, payments: 0 },
    });
    s.fallBehind(121);
    expect((await s.ask("/health")).statusCode).toBe(503);
    s.fallBehind(0);
    expect((await s.ask("/health")).statusCode).toBe(200);
    s.at(T + 31);
    s.block("aaa");
    expect((await s.ask("/health")).statusCode).toBe(503);
  });
});
