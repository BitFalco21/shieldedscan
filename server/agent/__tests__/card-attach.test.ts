import { describe, expect, it } from "vitest";
import { parseEntityCard, type CardPool, type Transaction, type TxCard } from "@/domain";
import { AgentTools } from "../tools";
import { attachedCard, cardsToShow, roundCardNote } from "../tools/card-attach";
import { BLOCK, FIXTURE_NOW_MS, makeChain, makeV1, TX } from "../testing/fixture-world";

/** The card a lookup holds, over the real routes: what it says of every shape a transaction takes. */

const A = "t1MYTMeWnm791LjZBAF9hxRLuT8VUssgWbH";
const B = "t1gsBrGZGMyDGZw2icGnMpVBuEGVWip5kH8";
const C = "t1SqwRAAdSig6dE4EBPLonAait219VmkUjP";
const D = "t1Xk5aSvQAwhjW6e7AFz1yJFbDVEmMcD8qv";
const at = (address: string, valueZat: number) => ({ address, valueZat });
const NONE = {
  transparentInputs: [],
  transparentOutputs: [],
  sprout: null,
  sapling: null,
  orchard: null,
  ironwood: null,
};
const sapling = (valueBalanceZat: number) => ({ spends: 1, outputs: 1, valueBalanceZat });
const orchard = (valueBalanceZat: number) => ({ actions: 2, valueBalanceZat });

const call = async (
  name: string,
  args: Record<string, unknown>,
  world: Parameters<typeof makeV1>[0] = {},
  tables = true,
) =>
  new AgentTools(makeV1(world), makeChain(), () => FIXTURE_NOW_MS, undefined, { tables }).dispatch(
    name,
    JSON.stringify(args),
  );

async function card(over: Partial<Transaction>): Promise<TxCard> {
  const tx: Transaction = { ...TX, isCoinbase: false, feeZat: 1000, ...NONE, ...over };
  const { attachedCard: c } = await call("lookup_transaction", { txid: tx.txid }, { tx });
  if (c?.kind !== "transaction") throw new Error("no card");
  expect(parseEntityCard(JSON.parse(JSON.stringify(c)))).toEqual(c);
  return c;
}

const sum = (rows: CardPool[]) =>
  rows.reduce((n, r) => n + (typeof r.zat === "number" ? r.zat : Number.NaN), 0);
/** What went in is what came out and the fee, whenever every balance is published. */
const balances = (c: TxCard) => {
  expect(c.restZat).toBe(0);
  expect(c.inputs.whole!.totalZat + sum(c.pools.from)).toBe(
    c.outputs.whole!.totalZat + sum(c.pools.to) + c.feeZat!,
  );
};

describe("a transaction's card", () => {
  it("shielding: one address over several inputs is one row with its sum", async () => {
    const c = await card({
      transparentInputs: [at(A, 500), at(A, 5_500)],
      ironwood: orchard(5_000),
    });
    expect(c.label).toBe("SHIELDING");
    expect(c.inputs).toEqual({
      entries: 2,
      whole: {
        totalZat: 6_000,
        addresses: 1,
        named: [{ address: A, zat: 6_000, entries: 2, postQuantum: false }],
        unnamed: { entries: 0, zat: 0 },
      },
    });
    expect(c.pools).toEqual({ from: [], to: [{ pool: "ironwood", zat: 5_000 }], also: [] });
    balances(c);
  });

  it("a migration states both published balances, and hides nothing that is public", async () => {
    const c = await card({ sapling: sapling(-100_000), ironwood: orchard(99_000) });
    expect(c.pools).toEqual({
      from: [{ pool: "sapling", zat: 100_000 }],
      to: [{ pool: "ironwood", zat: 99_000 }],
      also: [],
    });
    expect([c.limitLabel, c.limit]).toEqual([
      "NOT ON CHAIN",
      expect.stringMatching(/^Who moved it/),
    ]);
    balances(c);
  });

  it("pools moving opposite ways beside transparent value keep their own rows", async () => {
    const c = await card({
      transparentInputs: [at(A, 10_000)],
      transparentOutputs: [at(B, 4_000)],
      sapling: sapling(-50_000),
      orchard: orchard(55_000),
    });
    expect(c.label).toBe("MIXED");
    expect(c.pools.from).toEqual([{ pool: "sapling", zat: 50_000 }]);
    expect(c.pools.to).toEqual([{ pool: "orchard", zat: 55_000 }]);
    balances(c);
  });

  it("value that moved inside is hidden on both sides, in one pool or across two", async () => {
    const one = await card({ ironwood: orchard(-1_000) });
    const hidden = [{ pool: "ironwood", zat: "hidden" }];
    expect(one.pools).toEqual({ from: hidden, to: hidden, also: [] });
    const two = await card({ sapling: sapling(-400), orchard: orchard(-600) });
    expect(two.pools.to.map((p) => [p.pool, p.zat])).toEqual([
      ["orchard", "hidden"],
      ["sapling", "hidden"],
    ]);
  });

  it("value taken out of circulation is neither hidden nor part of the fee", async () => {
    const shielded = await card({ ironwood: orchard(-500_000) });
    expect(shielded.pools).toEqual({
      from: [{ pool: "ironwood", zat: 500_000 }],
      to: [],
      also: [],
    });
    expect(shielded.restZat).toBe(499_000);
    const transparent = await card({ transparentInputs: [at(A, 100_000)] });
    expect(transparent.restZat).toBe(99_000);
    expect((await card({ transparentInputs: [at(A, 1_000)] })).restZat).toBe(0);
    // With a fee that is not known, neither can be told.
    const unknown = await card({ ironwood: orchard(-1_000), feeZat: null });
    expect([unknown.pools.from[0]!.zat, unknown.restZat]).toEqual([1_000, null]);
  });

  it("Sprout's balance is not carried here, which is neither zero nor hidden", async () => {
    const sprout = { joinSplits: 1 };
    const row = { pool: "sprout", zat: "not-carried" };
    const into = await card({ transparentInputs: [at(A, 6_000)], sprout, feeZat: null });
    expect(into.pools).toEqual({ from: [], to: [row], also: [] });
    const outOf = await card({ transparentOutputs: [at(A, 6_000)], sprout, feeZat: null });
    expect(outOf.pools).toEqual({ from: [row], to: [], also: [] });
    // Beside another pool, which side it is on is not settled.
    const beside = await card({ sprout, sapling: sapling(9_000), feeZat: null });
    expect(beside.pools).toEqual({
      from: [],
      to: [{ pool: "sapling", zat: 9_000 }],
      also: [row],
    });
  });

  it("a pool whose balance is zero was used and moved nothing", async () => {
    const c = await card({
      transparentInputs: [at(A, 6_000)],
      transparentOutputs: [at(B, 5_000)],
      orchard: orchard(0),
    });
    expect(c.pools).toEqual({ from: [], to: [], also: [{ pool: "orchard", zat: 0 }] });
    balances(c);
  });

  it("a coinbase has no fee and no inputs", async () => {
    const c = await card({
      isCoinbase: true,
      feeZat: null,
      transparentOutputs: [at(C, 7_000)],
      orchard: orchard(3_000),
    });
    expect([c.txKind, c.label, c.feeZat, c.inputs.entries]).toEqual([
      "coinbase",
      "COINBASE",
      null,
      0,
    ]);
    expect(c.pools.to).toEqual([{ pool: "orchard", zat: 3_000 }]);
  });

  it("names three addresses, counts four, and counts entries that name none", async () => {
    const three = await card({
      transparentInputs: [at(A, 1), at(B, 3), at(C, 2), at("", 1_000)],
      transparentOutputs: [at(A, 6)],
    });
    expect(three.inputs.whole!.named.map((a) => a.address)).toEqual([B, C, A]);
    expect(three.inputs.whole!.unnamed).toEqual({ entries: 1, zat: 1_000 });
    const four = await card({
      transparentInputs: [A, B, C, D].map((a) => at(a, 1)),
      feeZat: 0,
      transparentOutputs: [at(A, 4)],
    });
    expect(four.inputs.whole).toMatchObject({ addresses: 4, named: [], totalZat: 4 });
  });

  it("a side the API cut short has its true count and no figure", async () => {
    const c = await card({
      transparentInputs: Array.from({ length: 1_001 }, () => at(A, 10)),
      transparentOutputs: [at(B, 9_010)],
    });
    expect(c.inputs).toEqual({ entries: 1_001, whole: null });
    expect(c.outputs.whole!.totalZat).toBe(9_010);
  });

  it("a pending one has no block and no date", async () => {
    const c = await card({
      blockHeight: null,
      blockHash: null,
      timestamp: 0,
      transparentInputs: [at(A, 2_000)],
      transparentOutputs: [at(B, 1_000)],
    });
    expect(c.block).toBeNull();
    expect(c.asOf).toBeGreaterThan(1_700_000_000);
  });
});

describe("a block's and an address's card", () => {
  it("a block's holds what the API says, the coinbase in the transparent count", async () => {
    const world = { block: { ...BLOCK, txids: [TX.txid, "1".repeat(64)], totalFeeZat: 30_000 } };
    const body = await (await makeV1(world).request(`/v1/blocks/${BLOCK.height}`)).json();
    const byHeight = await call("lookup_block", { heightOrHash: String(BLOCK.height) }, world);
    const c = byHeight.attachedCard;
    expect(c).toMatchObject({
      kind: "block",
      hash: body.hash,
      txCount: 2,
      feesZat: 30_000,
      minerRewardZat: null,
      contents: { transparent: body.contents.transparent, mixed: 0, shielded: 1 },
    });
    const byHash = await call("lookup_block", { heightOrHash: BLOCK.hash }, world);
    expect(cardsToShow([c!, byHash.attachedCard!])).toHaveLength(1);
  });

  const TRANSPARENT = {
    kind: "transparent",
    address: A,
    balanceZat: 5,
    totalReceivedZat: 9,
    totalSentZat: 4,
    rank: null,
    txCount: null,
    rankAsOfHeight: 100,
    firstSeen: null,
    lastSeen: null,
    asOf: 1_800_000_000,
  };
  const address = (over: object) => attachedCard(`/v1/addresses/${A}`, { ...TRANSPARENT, ...over });

  it("says why there is no rank", () => {
    expect(address({ unknowns: { rank: "nonexistent" } })).toMatchObject({ noRank: "not-listed" });
    expect(address({ unknowns: { rank: "unmeasured" } })).toMatchObject({ noRank: "not-read" });
    expect(address({ rank: 2 })).toMatchObject({ rank: 2, noRank: null, rankHeight: 100 });
    expect(address({ rank: 2, rankAsOfHeight: null })).toBeNull();
  });

  it("a shielded address, a missing one and another route hold none", () => {
    expect(attachedCard("/v1/addresses/zs1x", { kind: "sapling", address: "zs1x" })).toBeNull();
    expect(attachedCard(`/v1/addresses/${A}/transactions`, TRANSPARENT)).toBeNull();
    expect(attachedCard(`/v1/transactions/${TX.txid}`, {})).toBeNull();
    expect(attachedCard(`/v1/transactions/${TX.txid}`, undefined)).toBeNull();
  });
});

describe("when a lookup holds a card", () => {
  it("not with the switch off, nor for a transaction that is not there", async () => {
    expect((await call("lookup_transaction", { txid: TX.txid })).attachedCard).toBeDefined();
    const off = await call("lookup_transaction", { txid: TX.txid }, {}, false);
    expect(off.attachedCard).toBeUndefined();
    const missing = await call("lookup_transaction", { txid: "0".repeat(64) });
    expect(missing.attachedCard).toBeUndefined();
  });

  it("not for an address read at a past moment, over a period or for its extremes", async () => {
    const info = { address: A, balanceZat: 5, totalReceivedZat: 9, totalSentZat: 4, txids: [] };
    const world = { address: { kind: "transparent", ...info } as never };
    const read = async (args: object) =>
      (await call("lookup_address", { address: A, ...args }, world)).attachedCard;
    expect(await read({})).toMatchObject({ balanceZat: 5 });
    expect(await read({ withTransactions: true })).toBeDefined();
    expect(await read({ balanceAt: "2026-01-01" })).toBeUndefined();
    expect(await read({ from: "2026-01-01", to: "2026-02-01" })).toBeUndefined();
    expect(await read({ withValueExtremes: true })).toBeUndefined();
  });
});

describe("what the model is told", () => {
  it("of each new card once, and that they are gone with a third subject", async () => {
    const tx = await card({ ironwood: orchard(-1_000) });
    const other = { ...tx, txid: "1".repeat(64) };
    const third = { ...tx, txid: "2".repeat(64) };
    expect(roundCardNote([], [tx])).toContain("sees a card with your answer for transaction");
    expect(roundCardNote([], [tx])).toContain("Always state the figure");
    expect(roundCardNote([], [tx])).not.toContain("It counts the");
    const many = { entries: 50, whole: null };
    expect(roundCardNote([], [{ ...tx, outputs: many }])).toContain("It counts the outputs and");
    expect(roundCardNote([tx], [tx, tx])).toBeNull();
    expect(roundCardNote([tx], [tx, other])).not.toContain(tx.txid.slice(0, 8));
    expect(roundCardNote([tx], [tx, other, third])).toContain("sees no card");
    // Never told of one, nothing to take back.
    expect(roundCardNote([], [tx, other, third])).toBeNull();
    expect(cardsToShow([tx, other, third])).toEqual([]);
  });
});
