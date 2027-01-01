import { describe, expect, it, vi } from "vitest";
import { API_GROUPS } from "@/api-catalogue";
import { canonicalPqAddress } from "@/domain";
import { bech32Encode, convertBits } from "@/domain/encoding/bech32";
import { f4jumble } from "@/domain/encoding/f4jumble";
import { AdmissionGate } from "../admission-gate";
import { ByteBudget } from "../v1/byte-budget";
import { MemoryStorePort } from "../crosschain-store";
import { NodeRpcError, type RpcAddressUtxos } from "../node-rpc";
import type { V1Error, V1UnspentOutputs } from "../v1/dto";
import { v1Routes } from "../v1/routes";
import { PQ_WITH_SHIELDED_NOTE } from "../pq-address";
import {
  askedAddress,
  UNSPENT_MAX_ENTRIES,
  V1_UNSPENT_PATH,
  V1_UNSPENT_REGEXP,
  v1UnspentRoutes,
  type V1UnspentDeps,
} from "../v1/unspent";
import { documentedExample, shapeOf } from "./support/documented-shape";

/**
 * `/v1/addresses/{address}/unspent` over a fake node, through the whole of `/v1`: which addresses
 * may reach the node, what makes its answer unusable, and that no failure reads as "no coins".
 */

const ADDRESS = "t1a7HnBdsBSvkGZQXD5vPYqoWRvnpG555Jy";
const TIP = 3_738_688;
const HASH = "a".repeat(64);
const SCRIPT = `76a914${"0b".repeat(20)}88ac`;
const LOCK = "02127034ea074c20ff18143213343a9b2f9c98a9473872b6e3e467715125bdc8";
const PQ = canonicalPqAddress(LOCK, "mainnet");

/** A mainnet unified address of the given receivers, in the order of their type codes. */
const unified = (hrp: "u" | "tu", ...receivers: number[][]) => {
  const padding = new Uint8Array(16);
  for (let i = 0; i < hrp.length; i++) padding[i] = hrp.charCodeAt(i);
  const jumbled = f4jumble(Uint8Array.from([...receivers.flat(), ...padding]))!;
  return bech32Encode(hrp, convertBits(jumbled, 8, 5, true)!, "bech32m");
};
const bytes = (hex: string) => [...Buffer.from(hex, "hex")];
const P2PKH = [0x00, 20, ...bytes("0b".repeat(20))];
const P2SH = [0x01, 20, ...bytes("0c".repeat(20))];
const ORCHARD = [0x03, 43, ...new Array<number>(43).fill(9)];
const PQ_RECEIVER = [0x04, 33, 1, ...bytes(LOCK)];

type Coin = RpcAddressUtxos["utxos"][number];
const coin = (n: number, over: Partial<Coin> = {}): Coin => ({
  address: ADDRESS,
  txid: n.toString(16).padStart(64, "0"),
  outputIndex: 0,
  script: SCRIPT,
  satoshis: 1_000 + n,
  height: 1_000_000 + n,
  ...over,
});
const answer = (utxos: Coin[], over: Partial<RpcAddressUtxos> = {}): RpcAddressUtxos => ({
  utxos,
  hash: HASH,
  height: TIP,
  ...over,
});

function harness(over: Partial<V1UnspentDeps> = {}) {
  const state = { nodeTip: TIP, indexTip: TIP as number | null, entries: 3, clock: 1_800_000_000 };
  const list = vi.fn(async (_address: string) => answer([coin(1), coin(2)]));
  const count = vi.fn(async (_asked: unknown, _limit: number) => ({
    tip: state.indexTip,
    entries: state.entries,
  }));
  const network = over.network ?? "mainnet";
  const app = v1Routes({
    network,
    store: new MemoryStorePort(),
    enabledProtocols: {},
    extensions: [
      {
        routes: v1UnspentRoutes({
          network,
          node: { getTipHeight: async () => state.nodeTip, getAddressUtxos: list },
          index: count,
          now: () => state.clock * 1_000,
          ...over,
        }),
        endpoints: [V1_UNSPENT_PATH],
      },
    ],
  } as unknown as Parameters<typeof v1Routes>[0]);
  const get = async (address = ADDRESS, query = "") => {
    const res = await app.request(`/v1/addresses/${address}/unspent${query}`);
    return { res, status: res.status, body: (await res.json()) as V1UnspentOutputs & V1Error };
  };
  return { state, list, count, get, app };
}

describe("an address's unspent outputs", () => {
  it("states every coin, their sum, and the block they were read at", async () => {
    const h = harness();
    // Two outputs of one transaction, and one worth nothing: both are coins of their own.
    h.list.mockResolvedValue(
      answer([coin(1), coin(1, { outputIndex: 1 }), coin(2, { satoshis: 0 })]),
    );
    const { res, status, body } = await h.get();
    expect(status).toBe(200);
    expect(body).toEqual({
      address: ADDRESS,
      pqLock: null,
      block: { height: TIP, hash: HASH },
      count: 3,
      totalZat: 2_002,
      unspent: [
        { ...pick(coin(1)), outputIndex: 0, valueZat: 1_001 },
        { ...pick(coin(1)), outputIndex: 1, valueZat: 1_001 },
        { ...pick(coin(2)), outputIndex: 0, valueZat: 0 },
      ],
      asOf: h.state.clock,
    });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(shapeOf(body)).toEqual(shapeOf(documentedExample(V1_UNSPENT_PATH)));
  });

  it("answers an address that holds nothing with an empty list", async () => {
    const h = harness();
    h.list.mockResolvedValue(answer([]));
    const { status, body } = await h.get();
    expect(status).toBe(200);
    expect(body).toMatchObject({ count: 0, totalZat: 0, unspent: [] });
  });

  it("reads a post-quantum address by its lock, and says its coins have no script", async () => {
    const h = harness();
    h.list.mockResolvedValue(answer([coin(1, { address: PQ, script: "" })]));
    const { status, body } = await h.get(PQ);
    expect(status).toBe(200);
    expect(h.count.mock.calls[0]![0]).toMatchObject({ pqLock: LOCK });
    expect(body).toMatchObject({ address: PQ, pqLock: LOCK, count: 1 });
    expect(body.unspent[0]!.scriptHex).toBeNull();
    expect(body).not.toHaveProperty("note");
  });

  it("tells each caller what their own spelling of a post-quantum address leaves out", async () => {
    const h = harness();
    h.list.mockResolvedValue(answer([coin(1, { address: PQ, script: "" })]));
    const withOrchard = unified("tu", ORCHARD, PQ_RECEIVER);
    // Asked together, so that both are served by one read.
    for (const order of [
      [PQ, withOrchard],
      [withOrchard, PQ],
    ]) {
      h.list.mockClear();
      const answers = await Promise.all(order.map((address) => h.get(address)));
      expect(h.list).toHaveBeenCalledTimes(1);
      expect(h.list).toHaveBeenCalledWith(PQ);
      const noteOf = (address: string) => answers[order.indexOf(address)]!.body.note;
      expect(noteOf(PQ)).toBeUndefined();
      expect(noteOf(withOrchard)).toBe(PQ_WITH_SHIELDED_NOTE);
    }
  });
});

const pick = (c: Coin) => ({ txid: c.txid, scriptHex: c.script, blockHeight: c.height });

describe("an address whose coins it cannot state", () => {
  it.each([
    [
      "a shielded one",
      "zs1z7rejlpsa98s2rrrfkwmaxu53e4ue0ulcrw0h4x5g8jl04tak0d3mm47vdtahatqrlkngh9sly",
      "shielded",
    ],
    ["a TEX one", "tex1s2rt77ggv6q989lr49rkgzmh5slsksa9khdgte", "TEX"],
    [
      "a tu address with a transparent receiver alone",
      "tu105yqwm3wcnkkmh45zl9acw9q4fcgmxn75wlgqdlhn0p2y8nqj75f22kfsptd2ysn448",
      "t1JWm9xJLM9qcJyPgLfg1bHbZDUd4PKpqXb",
    ],
    ["one with a t1 receiver", unified("u", P2PKH, ORCHARD), "ask with t1"],
    ["one with a t3 receiver", unified("u", P2SH, ORCHARD), "ask with t3"],
    ["a unified one without either", unified("u", ORCHARD), "encrypted on-chain by design"],
    ["no address", "hello", "not a Zcash address"],
  ])("refuses %s without asking the node", async (_what, address, why) => {
    const h = harness();
    const { status, body } = await h.get(address);
    expect(status).toBe(400);
    expect(body.error.code).toBe("invalid_parameter");
    expect(body.error.message).toContain(why);
    expect(h.list).not.toHaveBeenCalled();
    expect(h.count).not.toHaveBeenCalled();
  });

  it("refuses the other network's, and names the API that has it", async () => {
    for (const [network, address, host] of [
      ["mainnet", "tmTwLU5Y855hfBZ25ZaWuTvcrqjrCMFAZR9", "https://api-testnet.shieldedscan.xyz"],
      ["testnet", ADDRESS, "https://api.shieldedscan.xyz"],
      ["testnet", PQ, "https://api.shieldedscan.xyz"],
    ] as const) {
      const h = harness({ network });
      const { status, body } = await h.get(address);
      expect(status, address).toBe(400);
      expect(body.error.message, address).toContain(host);
      expect(h.list).not.toHaveBeenCalled();
    }
  });

  it("checks the network itself, not trusting the route above it", () => {
    expect(() => askedAddress("tmTwLU5Y855hfBZ25ZaWuTvcrqjrCMFAZR9", "mainnet")).toThrow();
    expect(() => askedAddress(ADDRESS, "testnet")).toThrow();
  });

  it("calls a checksum that does not hold a bad address, not an outage, every time", async () => {
    const h = harness();
    h.list.mockRejectedValue(new NodeRpcError("getaddressutxos", "-5 parse error: invalid", -5));
    expect((await h.get()).status).toBe(400);
    expect((await h.get()).status).toBe(400);
    expect(h.list).toHaveBeenCalledTimes(2);
  });

  it("refuses a busy one before asking the node, and serves one at the limit", async () => {
    const h = harness();
    h.state.entries = UNSPENT_MAX_ENTRIES + 1;
    const refused = await h.get();
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe("too_large");
    expect(h.list).not.toHaveBeenCalled();
    h.state.entries = UNSPENT_MAX_ENTRIES;
    expect((await h.get()).status).toBe(200);
    expect(h.count.mock.calls[0]![1]).toBe(UNSPENT_MAX_ENTRIES + 1);
  });

  it("documents the limit it applies", () => {
    const entry = API_GROUPS.flatMap((g) => g.endpoints).find((e) => e.path === V1_UNSPENT_PATH)!;
    expect(entry.description).toContain(`Past ${UNSPENT_MAX_ENTRIES.toLocaleString("en-US")}`);
  });

  it("takes no parameter", async () => {
    expect((await harness().get(ADDRESS, "?limit=1")).status).toBe(400);
  });
});

describe("a failure is never an empty list", () => {
  it.each<[string, RpcAddressUtxos | unknown]>([
    ["another address", answer([coin(1, { address: "t1Zf3LguvARoFTuwHGgViDi2UwWJPQLyd7s" })])],
    ["the same coin twice", answer([coin(1), coin(1)])],
    ["a coin newer than its block", answer([coin(1, { height: TIP + 1 })])],
    ["coins out of order", answer([coin(2), coin(1)])],
    ["a fractional value", answer([coin(1, { satoshis: 1.5 })])],
    ["a negative value", answer([coin(1, { satoshis: -1 })])],
    ["no script", answer([coin(1, { script: "" })])],
    ["a cut txid", answer([coin(1, { txid: "abc" })])],
    ["no list", { hash: HASH, height: TIP }],
    ["a bare list", []],
    ["no hash", answer([], { hash: "" })],
    ["an old block", answer([coin(1)], { height: TIP - 3 })],
  ])("503 when the node's answer has %s", async (_what, bad) => {
    const h = harness();
    h.list.mockResolvedValue(bad as RpcAddressUtxos);
    const { res, status, body } = await h.get();
    expect(status).toBe(503);
    expect(body.error.code).toBe("upstream_unavailable");
    expect(res.headers.get("retry-after")).toBe("5");
  });

  it("503 while the index is not level with the node, whichever is behind", async () => {
    for (const indexTip of [TIP - 3, TIP + 3, null, NaN]) {
      const h = harness();
      h.state.indexTip = indexTip;
      expect((await h.get()).status, String(indexTip)).toBe(503);
      expect(h.list).not.toHaveBeenCalled();
    }
    const h = harness();
    h.state.indexTip = TIP - 2;
    expect((await h.get()).status).toBe(200);
  });

  it("serves a list two blocks old, which is a block arriving and not a reorganisation", async () => {
    const h = harness();
    h.list.mockResolvedValue(answer([coin(1)], { height: TIP - 2 }));
    expect((await h.get()).status).toBe(200);
  });

  it.each([NaN, undefined, "3738688", -1])("503 when the node's height is %s", async (tip) => {
    const h = harness();
    h.state.nodeTip = tip as number;
    expect((await h.get()).status).toBe(503);
    expect(h.list).not.toHaveBeenCalled();
  });

  it("503 when the index gives no count", async () => {
    const h = harness();
    h.state.entries = NaN;
    expect((await h.get()).status).toBe(503);
    expect(h.list).not.toHaveBeenCalled();
  });

  it("503 without a node, and without an index to bound the read", async () => {
    const without = await harness({ node: undefined }).get();
    expect(without.status).toBe(503);
    // It never will answer: nothing invites a retry.
    expect(without.res.headers.get("retry-after")).toBeNull();
    const h = harness({ index: undefined });
    expect((await h.get()).status).toBe(503);
    expect(h.list).not.toHaveBeenCalled();
  });
});

describe("what one address can cost the node", () => {
  it("one read, however many ask for it at once, and a new one afterwards", async () => {
    const h = harness();
    const all = await Promise.all(Array.from({ length: 20 }, () => h.get()));
    expect(all.every((r) => r.status === 200)).toBe(true);
    expect(h.list).toHaveBeenCalledTimes(1);
    await h.get();
    expect(h.list).toHaveBeenCalledTimes(2);
  });

  it("is not asked again for a minute after it timed out, and is afterwards", async () => {
    const h = harness();
    h.list.mockRejectedValueOnce(
      new NodeRpcError("getaddressutxos", "The operation was aborted due to timeout"),
    );
    const first = await h.get();
    expect(first.status).toBe(503);
    expect(first.res.headers.get("retry-after")).toBe("60");
    h.state.clock += 20;
    const early = await h.get();
    expect(early.status).toBe(503);
    expect(early.res.headers.get("retry-after")).toBe("40");
    h.state.clock += 39;
    expect((await h.get()).status).toBe(503);
    expect(h.list).toHaveBeenCalledTimes(1);
    h.state.clock += 1;
    expect((await h.get()).status).toBe(200);
  });

  it.each(["fetch failed", "HTTP 500"])("is asked again at once after %s", async (why) => {
    const h = harness();
    h.list.mockRejectedValueOnce(new NodeRpcError("getaddressutxos", why));
    expect((await h.get()).status).toBe(503);
    expect((await h.get()).status).toBe(200);
  });

  it("serves long lists within a budget of bytes, and short ones all the while", async () => {
    const clock = { ms: 0 };
    const h = harness({ budget: new ByteBudget(3_000, 1_000, () => clock.ms) });
    const long = answer(Array.from({ length: 10 }, (_, i) => coin(i + 1)));
    h.list.mockResolvedValue(long);
    expect((await h.get()).status).toBe(200);
    const refused = await h.get();
    expect(refused.status).toBe(503);
    expect(refused.res.headers.get("retry-after")).toBe("2");
    h.list.mockResolvedValue(answer([coin(1)]));
    expect((await h.get()).status).toBe(200);
    h.list.mockResolvedValue(long);
    clock.ms += 3_000;
    expect((await h.get()).status).toBe(200);
  });

  it("counts no output as smaller than it is", async () => {
    const h = harness();
    const widest = Array.from({ length: 10 }, (_, i) =>
      coin(i + 1, { outputIndex: 99_999, satoshis: 2_100_000_000_000_000 - i }),
    );
    h.list.mockResolvedValue(answer(widest));
    const { body } = await h.get();
    expect(JSON.stringify(body.unspent).length / widest.length).toBeLessThanOrEqual(240);
  });

  it("runs as many reads as the gate admits, refuses the rest, and gives every slot back", async () => {
    const h = harness({ gate: new AdmissionGate(1, 1, 1_000) });
    let finish = () => {};
    h.list.mockImplementation(
      (address) =>
        new Promise((resolve) => {
          finish = () => resolve(answer([coin(1, { address })]));
        }),
    );
    const others = ["t1Zf3LguvARoFTuwHGgViDi2UwWJPQLyd7s", "t1RRPd8TJHn4RJSoMH1L3YC5Fx57CybhNMn"];
    const first = h.get();
    const second = h.get(others[0]);
    await vi.waitFor(() => expect(h.list).toHaveBeenCalledTimes(1));
    const third = await h.get(others[1]);
    expect(third.status).toBe(503);
    expect(third.res.headers.get("retry-after")).toBe("5");
    finish();
    expect((await first).status).toBe(200);
    await vi.waitFor(() => expect(h.list).toHaveBeenCalledTimes(2));
    finish();
    expect((await second).status).toBe(200);
    // A read that failed gives its slot back too.
    h.list.mockRejectedValueOnce(new Error("boom"));
    expect((await h.get()).status).toBe(503);
    h.list.mockResolvedValue(answer([coin(1)]));
    expect((await h.get()).status).toBe(200);
  });
});

it("has one path pattern, which no neighbouring path matches", () => {
  const rx = new RegExp(V1_UNSPENT_REGEXP);
  expect(rx.test(V1_UNSPENT_PATH.replace("{address}", ADDRESS))).toBe(true);
  for (const other of ["", "/transactions", "/export", "/activity"])
    expect(rx.test(`/v1/addresses/${ADDRESS}${other}`)).toBe(false);
});
