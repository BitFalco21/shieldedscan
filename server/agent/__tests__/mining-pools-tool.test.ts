import { describe, expect, it } from "vitest";
import { AgentTools } from "../tools";
import { ADDRESS_INFO, BLOCK, FIXTURE_NOW_MS, makeChain, makeV1 } from "../testing/fixture-world";

/**
 * Zeno and the mining pools: the `/miners` page's figures through `chain_activity`, and a pool's
 * reviewed name where the page prints it — on the payout address's own page and on the block it
 * mined — never on an address no review names.
 */

const FOUNDRY = "t1SqwRAAdSig6dE4EBPLonAait219VmkUjP";

const dispatch = async (
  name: string,
  args: Record<string, unknown>,
  world = makeV1({
    address: { ...ADDRESS_INFO, address: FOUNDRY },
    block: { ...BLOCK, miner: { kind: "transparent", address: FOUNDRY } },
  }),
) =>
  (
    await new AgentTools(world, makeChain(), () => FIXTURE_NOW_MS).dispatch(
      name,
      JSON.stringify(args),
    )
  ).content;

describe("chain_activity 'mining-pools' and 'nsm'", () => {
  it("reads the pools over the window asked for, with the note before the data", async () => {
    const content = await dispatch("chain_activity", { mode: "mining-pools", lastDays: 7 });
    expect(content).toMatch(/^<note source="GET \/v1\/analytics\/mining-pools\?window=7d">/);
    expect(content).toContain('"name": "ViaBTC"');
    expect(content).toMatch(/LOWER BOUND/);
    // The basis paragraph is the note's job, not read twice.
    expect(content).not.toContain('"basis": "A mining pool here');
  });

  it("reads a year as 1y and all of history as all, never both at once", async () => {
    expect(await dispatch("chain_activity", { mode: "mining-pools", lastDays: 365 })).toMatch(
      /^<note source="GET \/v1\/analytics\/mining-pools\?window=1y">/,
    );
    expect(await dispatch("chain_activity", { mode: "nsm", allTime: true })).toMatch(
      /^<note source="GET \/v1\/analytics\/nsm\?window=all">/,
    );
    expect(
      await dispatch("chain_activity", { mode: "mining-pools", allTime: true, lastDays: 30 }),
    ).toMatch(/not both/);
  });

  it("refuses a window the page does not serve, naming the mode that answers it", async () => {
    expect(await dispatch("chain_activity", { mode: "mining-pools", lastDays: 60 })).toMatch(
      /7, 30, 90 or 365.*allTime/,
    );
    expect(
      await dispatch("chain_activity", { mode: "nsm", from: "2026-01-01", to: "2026-02-01" }),
    ).toMatch(/'nsm' takes lastDays .* not from\/to$/);
    // A calendar month is there by named pool, so it never sends the reader to payout addresses.
    const calendar = await dispatch("chain_activity", {
      mode: "mining-pools",
      from: "2026-12-01",
      to: "2027-01-01",
    });
    expect(calendar).toMatch(/same from\/to with groupBy 'month'/);
    expect(calendar).not.toMatch(/payout address/);
    expect(await dispatch("chain_activity", { mode: "mining-pools", groupBy: "day" })).toMatch(
      /pass miningPool/,
    );
  });

  it("reads one pool with its newest blocks, and a compact series", async () => {
    const one = await dispatch("chain_activity", { mode: "mining-pools", miningPool: "foundry" });
    expect(one).toContain('"name": "Foundry USA"');
    expect(one).toContain(FOUNDRY);
    const series = await dispatch("chain_activity", {
      mode: "mining-pools",
      groupBy: "month",
      miningPool: "foundry",
    });
    expect(series).toContain('"sharePct"');
    expect(series).not.toContain('"reward"');
  });

  it("gives the whole months asked for by named pool, of any year", async () => {
    const months = (from?: string, to?: string, more = {}) =>
      dispatch("chain_activity", { mode: "mining-pools", groupBy: "month", from, to, ...more });
    const periodsOf = (content: string) =>
      [...content.matchAll(/"period": "([^"]+)"/g)].map((m) => m[1]!.slice(0, 7));
    const all = periodsOf(await months());
    expect(all.length).toBeGreaterThan(2);
    const old = all[0]!;
    const next = all[1]!;
    const one = await months(`${old}-01`, `${next}-01`);
    expect(periodsOf(one)).toEqual([old]);
    expect(one).toContain(`"toExclusive": "${next}"`);
    expect(one).toContain('"sharePct"');
    // The pools it names are those that mined in that month.
    const named = [...one.matchAll(/"id": "([^"]+)"/g)].map((m) => m[1]!).sort();
    const mined = [...one.matchAll(/"group": "([^"]+)"/g)].map((m) => m[1]!).sort();
    expect(named).toEqual(mined);
    expect(periodsOf(await months(`${next}-01`))).toEqual(all.slice(1));
    expect(await months("2099-01-01", "2099-02-01")).toContain("none of the months asked for");

    expect(await months("2026-07-03", "2026-08-01")).toMatch(/must each be the 1st of a month/);
    expect(await months("2026-08-01", "2026-07-01")).toMatch(/to must be after from/);
    expect(
      await dispatch("chain_activity", {
        mode: "mining-pools",
        groupBy: "day",
        miningPool: "foundry",
        from: "2026-07-01",
      }),
    ).toMatch(/takes no from\/to/);
  });

  it("sends a named month to its own pools, never to payout addresses", async () => {
    const content = await dispatch("chain_activity", { mode: "mining-pools", lastDays: 30 });
    expect(content).toMatch(/named month call again with groupBy 'month'/);
    expect(content).not.toMatch(/calendar month by payout address/);
  });

  it("splits the NSM balance into what it carried in and what fees added", async () => {
    const content = await dispatch("chain_activity", { mode: "nsm", lastDays: 7 });
    expect(content).toContain('"carriedIn"');
    expect(content).toContain('"fromFees"');
    expect(content).toMatch(/LARGER THAN THE FEES/);
  });
});

describe("a pool's name where the page prints it", () => {
  it("names the pool on its payout address and on the block it mined", async () => {
    const address = await dispatch("lookup_address", { address: FOUNDRY });
    expect(address).toMatch(/"miningPool": \{\s*"id": "foundry",\s*"name": "Foundry USA"/);
    const block = await dispatch("lookup_block", { heightOrHash: String(BLOCK.height) });
    expect(block).toMatch(/"miningPool": \{\s*"id": "foundry"/);
  });

  it("names nothing for an address no review names", async () => {
    const address = await dispatch("lookup_address", { address: ADDRESS_INFO.address }, makeV1());
    expect(address).not.toContain('"miningPool"');
  });
});
