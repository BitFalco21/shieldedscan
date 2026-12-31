// @vitest-environment node
import { request, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { canonicalPqAddress } from "@/domain";

/** The stream as the testnet container runs it: the network is read once, as the process starts. */

const LOCK = "36978e25b8c6e43786f921668dc4ac7b1add7dbd779a63f95ce66774ee5a3ca7";
const TM = "tmBsTi2xWTjUdEXnuTceL7fecEQKeWaPDJd";
const T2 = "t26YoyZ1iPgiMEWL4zGUm74eVWfhyDMXzY2";
const TUTEST = canonicalPqAddress(LOCK, "testnet");
const T1 = "t1a7HnBdsBSvkGZQXD5vPYqoWRvnpG555Jy";

beforeAll(() => {
  vi.resetModules();
  vi.stubEnv("ZCASH_NETWORK", "testnet");
});
afterAll(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("what can be watched on testnet", () => {
  async function watch(list: string[], decodes = () => 1) {
    const { DecodeBudget, parseWatch } = await import("../stream/watch-command");
    return parseWatch(JSON.stringify({ watch: list }), new Map(), new DecodeBudget(decodes));
  }

  it("takes testnet's addresses, the post-quantum one by its lock", async () => {
    expect([...(await watch([TM, T2, TUTEST])).names]).toEqual([
      [TM, TM],
      [T2, T2],
      [LOCK, TUTEST],
    ]);
  });

  it.each([T1, canonicalPqAddress(LOCK, "mainnet")])(
    "refuses mainnet's %s and names the host to ask",
    async (address) => {
      await expect(watch([address])).rejects.toMatchObject({
        event: {
          code: "invalid_address",
          message: expect.stringMatching(
            /tm, t2.*mainnet one, for https:\/\/api\.shieldedscan\.xyz$/,
          ),
        },
      });
    },
  );

  it("refuses a mistyped one without calling it another network's", async () => {
    await expect(watch([TM.replace(/.$/, "x")])).rejects.toMatchObject({
      event: { message: expect.not.stringContaining("mainnet") },
    });
  });

  it("counts its post-quantum addresses against their own cap", async () => {
    const { V1_STREAM_LIMITS } = await import("../v1/descriptor");
    const many = Array.from({ length: V1_STREAM_LIMITS.watching.postQuantum + 1 }, (_, i) =>
      canonicalPqAddress(i.toString(16).padStart(64, "0"), "testnet"),
    );
    await expect(watch(many)).rejects.toMatchObject({ event: { code: "too_many_addresses" } });
  });
});

describe("the check of the database's chain", () => {
  async function check(firsts: (string | null | Error)[], network: "mainnet" | "testnet") {
    const { holdsChain } = await import("../stream/chain-check");
    const said: string[] = [];
    const firstBlock = async () => {
      const next = firsts.shift()!;
      if (next instanceof Error) throw next;
      return next;
    };
    return { ok: await holdsChain({ firstBlock }, network, (m) => said.push(m), 1), said };
  }

  it("passes this chain's, refuses the other's, and waits for one that cannot be read", async () => {
    const { FIRST_BLOCK } = await import("../stream/chain-check");
    expect((await check([FIRST_BLOCK.testnet], "testnet")).ok).toBe(true);
    expect((await check([FIRST_BLOCK.mainnet], "mainnet")).ok).toBe(true);
    expect((await check([FIRST_BLOCK.mainnet], "testnet")).ok).toBe(false);
    expect((await check([FIRST_BLOCK.testnet], "mainnet")).ok).toBe(false);
    const late = await check([new Error("down"), FIRST_BLOCK.testnet], "testnet");
    expect(late).toEqual({ ok: true, said: ["the first block cannot be read yet"] });
    expect((await check([null], "testnet")).ok, "an index that starts later").toBe(true);
  });
});

describe("the stream on testnet", () => {
  async function serve() {
    const [{ Clients }, { EventLog }, { Feed }, { createStreamServer }, { Movements }, support] =
      await Promise.all([
        import("../stream/clients"),
        import("../stream/event-log"),
        import("../stream/feed"),
        import("../stream/http"),
        import("../stream/movements"),
        import("./support/stream-chain"),
      ]);
    const now = 1_798_000_000;
    const log = new EventLog("run");
    const feed = new Feed(log, now);
    feed.onBlocks({ blocks: support.chain(100, "aaa"), nodeTip: null }, now);
    feed.onPending({ span: support.watchSpan(), rows: [] }, now);
    const server = createStreamServer({
      log,
      feed,
      clients: new Clients(log, new Movements()),
      now: () => now,
      stopping: () => false,
      late: () => ({ addresses: 0, mined: 0, payments: 0 }),
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const ask = (path: string) =>
      new Promise<IncomingMessage>((resolve, reject) => {
        request({ port, host: "127.0.0.1", path, agent: false }, resolve).on("error", reject).end();
      });
    const close = () => {
      server.closeAllConnections();
      server.close();
    };
    return { ask, close };
  }

  it("names its chain before anything else", async () => {
    const { ask, close } = await serve();
    try {
      const res = await ask("/v1/stream");
      expect(res.headers["x-zcash-network"]).toBe("testnet");
      let text = "";
      res.setEncoding("utf8").on("data", (chunk: string) => (text += chunk));
      await vi.waitFor(() => expect(text).toContain("event: hello"));
      const hello = JSON.parse(/event: hello\ndata: (.+)/.exec(text)![1]!);
      expect(hello.network).toBe("testnet");
      // What was counted on mainnet is no figure about this chain.
      expect(hello.channels.mempool.limits).not.toMatch(/\d/);
    } finally {
      close();
    }
  });

  it("has no swaps to offer, and says which channels it has", async () => {
    const { ask, close } = await serve();
    try {
      const res = await ask("/v1/stream?channels=blocks,swaps");
      expect(res.statusCode).toBe(400);
      let text = "";
      for await (const chunk of res) text += chunk;
      expect(JSON.parse(text).error.message).toBe(
        "channels: blocks, mempool, mined, separated by commas",
      );
    } finally {
      close();
    }
  });

  it("never reads swaps, whose table is empty there", async () => {
    const { createStreamService } = await import("../stream/service");
    const silent = () => new Promise<never>(() => undefined);
    const swaps = vi.fn(silent);
    const reader = {
      ...{ blocks: silent, pending: silent, movements: silent, held: silent },
      ...{ sides: silent, owners: silent, mined: silent, swaps },
    };
    const service = createStreamService({ reader, report: () => undefined });
    service.start();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(swaps).not.toHaveBeenCalled();
    await service.stop();
  });
});
