// @vitest-environment node
import { request } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { base58checkEncode } from "@/domain/encoding/base58check";
import { Clients } from "../stream/clients";
import { EventLog } from "../stream/event-log";
import { Feed } from "../stream/feed";
import { createStreamServer } from "../stream/http";
import { Movements, type Movement } from "../stream/movements";
import { V1_STREAM_LIMITS } from "../v1/descriptor";
import { WEBSOCKET_BASE_URL } from "@/api-catalogue/base-url";
import { DecodeBudget } from "../stream/watch-command";
import { linesHeld, startPublished } from "./support/published-client";
import { chain, pendingRow, watchSpan } from "./support/stream-chain";

/** The stream over a WebSocket, at the socket. */

const T = 1_798_000_000;
const MINE = base58checkEncode(Uint8Array.from([0x1c, 0xb8, ...new Array<number>(20).fill(3)]));
const from = (address: string) => ({ "X-Forwarded-For": address });
const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** As long as a real one, which is all that a `watch` may continue from. */
const hashOf = (short: string) => short.replace("-", "").padStart(64, "0");
const blocksOf = (forks: string) =>
  chain(100, forks).map((block) => ({
    ...block,
    hash: hashOf(block.hash),
    prevHash: hashOf(block.prevHash),
  }));

interface Message {
  id?: string;
  event: string;
  data: Record<string, unknown>;
}

async function serve({ ready = true } = {}) {
  let stopping = false;
  const log = new EventLog("run");
  const feed = new Feed(log, T);
  const movements = new Movements();
  const clients = new Clients(log, movements);
  let forks = "aaa";
  if (ready) {
    feed.onBlocks({ blocks: blocksOf(forks), nodeTip: null }, T);
    feed.onPending({ span: watchSpan(), rows: [] }, T);
  }
  const server = createStreamServer({
    log,
    feed,
    clients,
    now: () => T,
    stopping: () => stopping,
    late: () => ({ addresses: 0, mined: 0, payments: 0 }),
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  closers.push(() => server.close());

  function open(query = "", headers: Record<string, string> = {}) {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/v1/stream${query}`, { headers });
    const messages: Message[] = [];
    const texts: string[] = [];
    let closed: number | null = null;
    let refused: number | null = null;
    socket.on("message", (data) => {
      texts.push(String(data));
      messages.push(JSON.parse(String(data)) as Message);
    });
    socket.on("close", (code) => (closed = code));
    socket.on("unexpected-response", (_req, res) => {
      refused = res.statusCode ?? 0;
      res.resume();
    });
    socket.on("error", () => undefined);
    closers.push(() => socket.terminate());
    return {
      socket,
      messages,
      texts,
      send: (message: unknown) =>
        socket.send(typeof message === "string" ? message : JSON.stringify(message)),
      until: (event: string, count = 1) =>
        vi.waitFor(() => {
          const found = messages.filter((m) => m.event === event);
          expect(found.length, event).toBeGreaterThanOrEqual(count);
          return found.at(-1)!;
        }, 3_000),
      closed: () =>
        vi.waitFor(() => {
          expect(closed).not.toBeNull();
          return closed;
        }, 7_000),
      refused: () =>
        vi.waitFor(() => {
          expect(refused).not.toBeNull();
          return refused;
        }),
    };
  }

  return {
    port,
    clients,
    feed,
    open,
    /** A block on top, or in place of the newest ones, whose movements are read at once. */
    block(moved: Partial<Movement>[] = [], fork = "a", replaced = 0) {
      forks = forks.slice(0, forks.length - replaced) + fork;
      const blocks = blocksOf(forks);
      feed.onBlocks({ blocks, nodeTip: null }, T);
      for (const { hash } of blocks) {
        if (movements.of(hash) !== undefined) continue;
        const base = { key: MINE, txid: "t", coinbase: false, receivedZat: 1, sentZat: 0 };
        const tip = hash === blocks.at(-1)!.hash;
        const read = { movements: tip ? moved.map((m) => ({ ...base, ...m })) : [] };
        movements.put(hash, { ...read, unresolvedInputs: 0 }, blocks);
      }
      clients.sendAll();
    },
    transaction(n: number) {
      feed.onPending({ span: watchSpan({ lastPollAt: T }), rows: [pendingRow(n)] }, T);
      clients.sendAll();
    },
    stop: () => (stopping = true),
    sockets: () => new Promise<number>((resolve) => server.getConnections((_e, n) => resolve(n))),
  };
}

describe("the messages", () => {
  it("are the plain stream's events, id and data alike, one JSON object each", async () => {
    const s = await serve();
    const c = s.open();
    const plain = await new Promise<string[]>((resolve) => {
      const lines: string[] = [];
      const req = request({ port: s.port, host: "127.0.0.1", path: "/v1/stream" }, (res) => {
        res.setEncoding("utf8");
        res.on("data", (text: string) => lines.push(text));
        resolve(lines);
      });
      req.on("error", () => undefined);
      req.end();
      closers.push(() => req.destroy());
    });
    await c.until("hello");
    s.block();
    s.transaction(1);
    s.clients.heartbeat((set) => s.feed.heartbeat(set.channels, T));
    await c.until("heartbeat");
    await vi.waitFor(() => expect(plain.join("")).toContain("event: heartbeat"));
    const events = [...plain.join("").matchAll(/^id: (.+)\nevent: (.+)\ndata: (.+)$/gm)];
    expect(events.map((e) => e[2])).toEqual(["hello", "block", "transaction", "heartbeat"]);
    expect(c.texts).toEqual(
      events.map(([, id, e, d]) => `{"id":"${id}","event":"${e}","data":${d}}`),
    );
  });

  it("continue from the last id, for the channels asked for", async () => {
    const s = await serve();
    s.block();
    s.block();
    const c = s.open("?channels=blocks&lastEventId=run-b-1");
    expect((await c.until("hello")).data.resumed).toBe(true);
    expect((await c.until("block")).data.height).toBe(104);
    expect(c.messages).toHaveLength(2);
    const lost = s.open("?lastEventId=old-bm-1");
    expect(await lost.until("reset")).toMatchObject({ data: { reason: "id-not-kept" } });
    expect(lost.messages[0]).not.toHaveProperty("id");
  });
});

describe("watching", () => {
  it("answers with the command's number, then tells of every block", async () => {
    const s = await serve();
    const c = s.open();
    await c.until("hello");
    c.send({ watch: [MINE], ref: 3 });
    expect((await c.until("watching")).data).toEqual({
      ref: 3,
      addresses: 1,
      after: { height: 102, hash: hashOf("102-a") },
      resumed: false,
    });
    s.block([{ txid: "paid" }]);
    expect(await c.until("addresses")).toEqual({
      event: "addresses",
      data: {
        block: { height: 103, hash: hashOf("103-a"), timestamp: T + 75 },
        movements: [{ address: MINE, txid: "paid", coinbase: false, receivedZat: 1, sentZat: 0 }],
        unresolvedInputs: 0,
      },
    });
  });

  it("keeps the old list when a command cannot be followed, and says why", async () => {
    const s = await serve();
    const c = s.open();
    await c.until("hello");
    c.send({ watch: [MINE] });
    await c.until("watching");
    c.send({ watch: ["t1nonsense"], ref: 1 });
    expect((await c.until("error")).data).toMatchObject({ ref: 1, code: "invalid_address" });
    c.socket.send(Buffer.from("{}"), { binary: true });
    expect((await c.until("error", 2)).data.code).toBe("invalid_message");
    s.block([{}]);
    expect((await c.until("addresses")).data.movements).toHaveLength(1);
  });

  it("needs the blocks channel, without which nobody would say what was undone", async () => {
    const s = await serve();
    const c = s.open("?channels=mempool");
    await c.until("hello");
    c.send({ watch: [MINE] });
    expect((await c.until("error")).data.code).toBe("needs_blocks_channel");
  });

  it("puts how far we have looked into the heartbeat of a client that watches, and no other", async () => {
    const s = await serve();
    const [watching, other] = [s.open(), s.open()];
    await other.until("hello");
    await watching.until("hello");
    watching.send({ watch: [MINE] });
    await watching.until("watching");
    const through = { height: 102, hash: hashOf("102-a") };
    s.clients.heartbeat((set, watches) =>
      s.feed.heartbeat(set.channels, T, watches.addresses ? { addresses: { through } } : {}),
    );
    expect((await watching.until("heartbeat")).data.addresses).toEqual({ through });
    expect((await other.until("heartbeat")).data).not.toHaveProperty("addresses");
  });

  it("writes neither an address watched nor anything sent to a log", async () => {
    const spies = (["log", "error", "warn", "info"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    const s = await serve();
    const c = s.open("", from("203.0.113.7"));
    await c.until("hello");
    c.send({ watch: [MINE] });
    c.send(`{"watch":["uview1secret"`);
    c.send({ watch: ["uview1secret"] });
    await c.until("error", 2);
    s.block([{}]);
    await c.until("addresses");
    c.send("x".repeat(40_000));
    await c.closed();
    const logged = JSON.stringify(spies.map((spy) => spy.mock.calls));
    for (const text of [MINE, "uview1", "203.0.113.7"]) expect(logged).not.toContain(text);
    expect(c.texts.filter((t) => t.includes("uview1"))).toEqual([]);
  });
});

describe("a client that asks for too much", () => {
  const { messages } = V1_STREAM_LIMITS.watching;

  it("is told so and closed after too many messages", async () => {
    const s = await serve();
    const c = s.open();
    await c.until("hello");
    for (let i = 0; i <= messages; i += 1) c.send({ watch: [], ref: i });
    const closing = await c.until("closing");
    expect(closing.data.reason).toBe("too-many-messages");
    expect(closing.data.retryMs).toBeGreaterThanOrEqual(60_000);
    expect(await c.closed()).toBe(1008);
    expect(c.messages.filter((m) => m.event === "watching")).toHaveLength(messages);
    await vi.waitFor(() => expect(s.clients.size).toBe(0));
  });

  it("is closed after too many pings", async () => {
    const s = await serve();
    const c = s.open();
    await c.until("hello");
    for (let i = 0; i <= messages; i += 1) c.socket.ping();
    expect(await c.closed()).toBe(1008);
  });

  it("is closed for one message over the size, and nobody else notices", async () => {
    const s = await serve();
    const [large, other] = [s.open(), s.open()];
    await large.until("hello");
    await other.until("hello");
    large.send("x".repeat(33 * 1024));
    expect(await large.closed()).toBe(1009);
    s.block();
    await other.until("block");
  });
});

describe("a client that means harm", () => {
  /** A connection whose bytes are ours to write, after a proper handshake. */
  async function bare(port: number) {
    const socket = connect(port, "127.0.0.1");
    closers.push(() => socket.destroy());
    let text = "";
    socket.on("data", (data) => (text += String(data)));
    socket.on("error", () => undefined);
    socket.write(
      "GET /v1/stream HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n" +
        `Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${"A".repeat(22)}==\r\n\r\n`,
    );
    await vi.waitFor(() => expect(text).toContain("hello"));
    return { socket, said: () => text };
  }
  /** One masked frame; the mask is zero. */
  const frame = (head: number, body = "") =>
    Buffer.concat([Buffer.from([head, 0x80 | body.length, 0, 0, 0, 0]), Buffer.from(body)]);

  it("cannot pile up pieces of a message that never ends", async () => {
    const s = await serve();
    const { socket } = await bare(s.port);
    socket.write(frame(0x01, "x"));
    socket.write(Buffer.concat(Array.from({ length: 20 }, () => frame(0x00, "x"))));
    await vi.waitFor(() => expect(s.clients.size).toBe(0));
  });

  it("is closed for answers to pings we never sent", async () => {
    const s = await serve();
    const { socket, said } = await bare(s.port);
    socket.write(Buffer.concat(Array.from({ length: 20 }, () => frame(0x8a))));
    await vi.waitFor(() => expect(said()).toContain('"too-many-messages"'));
  });

  it("does not keep the socket of a refused upgrade", async () => {
    const s = await serve();
    const open = connect({ port: s.port, host: "127.0.0.1", allowHalfOpen: true });
    closers.push(() => open.destroy());
    open.on("error", () => undefined);
    open.resume();
    open.write(
      "GET /v1/stream?x=1 HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
    );
    await new Promise((resolve) => open.once("end", resolve));
    await vi.waitFor(async () => expect(await s.sockets()).toBe(0));
  });
});

describe("the door", () => {
  it("refuses what the plain stream refuses, with the same answer", async () => {
    const s = await serve();
    expect(await s.open("?x=1").refused()).toBe(400);
    expect(await s.open("/elsewhere").refused()).toBe(404);
    s.stop();
    expect(await s.open().refused()).toBe(503);
    expect(await (await serve({ ready: false })).open().refused()).toBe(503);
  });

  it("answers a refused upgrade with the error every endpoint gives", async () => {
    const s = await serve();
    const text = await raw(
      s.port,
      "GET /v1/stream?x=1 HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
    );
    expect(text).toMatch(/^HTTP\/1\.1 400 Bad Request\r\n/);
    expect(JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1))).toMatchObject({
      error: { code: "unknown_parameter" },
    });
  });

  it("sends the plain stream to a client that offers another upgrade", async () => {
    const s = await serve();
    const text = await raw(
      s.port,
      "GET /v1/stream HTTP/1.1\r\nHost: x\r\nConnection: Upgrade, HTTP2-Settings\r\nUpgrade: h2c\r\nHTTP2-Settings: AAMAAABk\r\n\r\n",
      "event: hello",
    );
    expect(text).toMatch(/^HTTP\/1\.1 200 OK\r\n/);
  });

  it("counts both kinds of connection together", async () => {
    const { perIp } = V1_STREAM_LIMITS.openAtOnce;
    const s = await serve();
    const first = s.open("", from("203.0.113.7"));
    await first.until("hello");
    for (let i = 1; i < perIp; i += 1) await s.open("", from("203.0.113.7")).until("hello");
    await raw(
      s.port,
      "GET /v1/stream HTTP/1.1\r\nHost: x\r\nX-Forwarded-For: 203.0.113.7\r\n\r\n",
      "event: hello",
      false,
    );
    expect((await first.until("closing")).data.reason).toBe("replaced");
    expect(await first.closed()).toBe(1001);
    expect(s.clients.size).toBe(perIp);
  });
});

/** The raw answer to a raw request, until it ends or holds `enough`. */
function raw(port: number, text: string, enough?: string, close = true): Promise<string> {
  return new Promise((resolve, reject) => {
    let answer = "";
    const socket = connect(port, "127.0.0.1", () => socket.write(text));
    socket.on("data", (data) => {
      answer += String(data);
      if (enough !== undefined && answer.includes(enough)) {
        if (close) socket.destroy();
        resolve(answer);
      }
    });
    socket.on("end", () => resolve(answer));
    socket.on("error", reject);
    closers.push(() => socket.destroy());
  });
}

describe("the end", () => {
  it("is announced with a time to come back, at a stop and after an hour", async () => {
    const s = await serve();
    const c = s.open();
    await c.until("hello");
    s.clients.endExpired(T + 66 * 60);
    expect((await c.until("closing")).data).toEqual({
      reason: "lifetime",
      retryMs: expect.any(Number) as number,
    });
    expect(await c.closed()).toBe(1001);
    const d = s.open();
    await d.until("hello");
    s.clients.endAll();
    expect((await d.until("closing")).data.reason).toBe("restarting");
    await vi.waitFor(() => expect(s.clients.size).toBe(0));
  });

  it("comes for one that has given no sign of life, and not for one that answers", async () => {
    const s = await serve();
    const alive = s.open();
    await alive.until("hello");
    const gone = s.open();
    await gone.until("hello");
    // As a client that vanished: whatever we send, nothing ever comes back.
    gone.socket.pause();
    for (let beat = 0; beat < 5; beat += 1) {
      const answered = new Promise((resolve) => alive.socket.once("ping", resolve));
      s.clients.heartbeat((set) => s.feed.heartbeat(set.channels, T));
      await answered;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await vi.waitFor(() => expect(s.clients.size).toBe(1));
    s.block();
    await alive.until("block");
  });
});

describe("the client in /api-docs", () => {
  const paid = (zat: number) => [{ receivedZat: zat }];

  /** Over a real socket and without its waits; `index` answers its reads. */
  function run(port: number, index: { items: object[] }) {
    const told: string[] = [];
    const asked: string[] = [];
    let running = true;
    const timers: NodeJS.Timeout[] = [];
    class Socket extends WebSocket {
      constructor(url: URL) {
        super(`ws://127.0.0.1:${port}${url.pathname}${url.search}`);
        expect(url.origin).toBe(WEBSOCKET_BASE_URL);
      }
      override send(data: string) {
        asked.push(data);
        super.send(data);
      }
    }
    const state = startPublished([MINE], {
      WebSocket: Socket,
      fetch: () =>
        Promise.resolve({ ok: true, json: () => Promise.resolve({ ...index, nextCursor: null }) }),
      setTimeout: (again) => running && timers.push(setTimeout(again, 20)),
      setInterval: (check, ms) => {
        const timer = setInterval(check, ms);
        timers.push(timer);
        return timer;
      },
      clearInterval: (timer) => clearInterval(timer),
      console: {
        log: (...words) => void told.push(words.join(" ")),
        error: (code) => void told.push(String(code)),
      },
    });
    closers.push(() => {
      running = false;
      timers.forEach(clearTimeout);
    });
    return { told, asked, state };
  }

  it("tells every payment once, or reads it, through reorgs and lost connections", async () => {
    const s = await serve();
    const index = { items: [] as object[] };
    const { told, asked, state } = run(s.port, index);
    const line = (height: number, zec: string) => `${height} ${MINE} ${zec} ZEC`;
    const expected: string[] = [];
    const shows = async (height: number, zec: string) => {
      expected.push(line(height, zec));
      await vi.waitFor(() => expect(told).toEqual(expected), 3_000);
    };
    await vi.waitFor(() => expect(state().told).toBe(102), 3_000);
    s.block(paid(1e8));
    await shows(103, "1");
    s.block(paid(2e8), "b", 1);
    await shows(103, "2");

    s.clients.endAll();
    s.block(paid(3e8));
    s.block();
    await shows(104, "3");
    await vi.waitFor(() => expect(state().told).toBe(105), 3_000);
    expect(asked).toHaveLength(2);
    expect(JSON.parse(asked[1]!)).toMatchObject({ watch: [MINE], after: { height: 103 } });

    // The block it was told of last is replaced while it is away: it reads again, and goes on.
    s.clients.endAll();
    index.items = [
      { txid: "read", blockHeight: 105, blockHash: hashOf("105-c") },
      { txid: "t", blockHeight: 103, blockHash: hashOf("103-b") },
    ];
    s.block(paid(4e8), "cc", 2);
    await vi.waitFor(() => expect(linesHeld(state()).join()).toContain("read"), 3_000);
    s.block(paid(5e8));
    await shows(106, "5");
    expect(linesHeld(state())).toEqual([
      `103 ${hashOf("103-b")} ${MINE} t`,
      `105 ${hashOf("105-c")} ${MINE} read`,
      `106 ${hashOf("106-a")} ${MINE} t`,
    ]);
  });

  it("asks again when we are busy", async () => {
    const take = vi.spyOn(DecodeBudget.prototype, "take").mockReturnValueOnce(false);
    const s = await serve();
    const { told, state } = run(s.port, { items: [] });
    await vi.waitFor(() => expect(state().told).toBe(102), 3_000);
    expect(told).toEqual(["busy"]);
    expect(take).toHaveBeenCalledTimes(2);
  });
});
