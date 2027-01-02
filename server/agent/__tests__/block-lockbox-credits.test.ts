import { describe, expect, it } from "vitest";
import { AgentTools } from "../tools";
import { withSubsidy } from "../tools/enrich";
import { BLOCK, FIXTURE_NOW_MS, makeChain, makeV1 } from "../testing/fixture-world";

/**
 * The part of a block's new ZEC that no coinbase output shows. Without it the model reads an empty
 * `fundingStreams` beside two equal rewards as "the miner kept the whole block reward".
 */

const read = async (name: string, args: Record<string, unknown>) =>
  (
    await new AgentTools(
      makeV1({ block: { ...BLOCK, height: 3_729_634, fundingStreams: [] } }),
      makeChain(),
      () => FIXTURE_NOW_MS,
    ).dispatch(name, JSON.stringify(args))
  ).content;

const subsidyAt = (height: number, fundingStreams: unknown[] = []) =>
  (withSubsidy({ height, fundingStreams }) as { subsidy?: Record<string, number> }).subsidy;

describe("a block's lockbox credits", () => {
  it.each([
    ["by height", "lookup_block", { heightOrHash: "3729634" }],
    ["by time", "lookup_block", { time: "2026-07-04T12:00:00Z" }],
    ["among the newest", "chain_activity", { mode: "recent-blocks" }],
  ])("reach the model as finished figures, read %s", async (_how, name, args) => {
    const text = await read(name, args);
    expect(text).toContain('"toLockboxesZec": "0.10416665"');
    expect(text).toContain('"toMinerZec": "0.41666668"');
    expect(text.match(/never call the miner's reward the whole block reward/g)).toHaveLength(1);
  });

  it("add up to what the block issued, before and after NU8", () => {
    expect(subsidyAt(3_729_634)).toEqual({
      newlyIssuedZat: 52_083_333,
      toMinerZat: 41_666_668,
      toNu6LockboxZat: 6_249_999,
      toFdldfLockboxZat: 4_166_666,
      toLockboxesZat: 10_416_665,
    });
    expect(subsidyAt(3_684_999)).toEqual({
      newlyIssuedZat: 52_083_333,
      toMinerZat: 41_666_668,
      toFundingStreamsZat: 4_166_666, // the stream output block 3,684,999 paid
      toNu6LockboxZat: 6_249_999,
      toLockboxesZat: 6_249_999,
    });
  });

  it("give the miner's part of the fees, never the block's total, and only where it adds up", () => {
    const block = { height: 3_729_634, totalFeeZat: 53_000, minerRewardZat: 41_687_868 };
    expect(withSubsidy(block)).toMatchObject({ minerFeesZat: 21_200 });
    const beforeNu7 = { height: 3_484_794, totalFeeZat: 521_900, minerRewardZat: 125_521_900 };
    expect(withSubsidy(beforeNu7)).toMatchObject({ minerFeesZat: 521_900 });
    // A real block whose fees do not divide evenly, listed above one whose fees are not known yet.
    const uneven = { height: 3_741_887, totalFeeZat: 59_856, minerRewardZat: 41_690_611 };
    const unread = { height: 3_741_930, totalFeeZat: null, minerRewardZat: 41_697_799 };
    const { items } = withSubsidy({ items: [unread, uneven] }) as { items: object[] };
    expect(items[0]).not.toHaveProperty("minerFeesZat");
    expect(items[0]).toHaveProperty("subsidy");
    expect(items[1]).toMatchObject({ minerFeesZat: 23_943 });
    expect(withSubsidy({ ...block, totalFeeZat: null })).not.toHaveProperty("minerFeesZat");
    expect(withSubsidy({ ...block, minerRewardZat: 41_687_867 })).not.toHaveProperty(
      "minerFeesZat",
    );
  });

  it("set the one-time lockbox payout apart from what the block issued", () => {
    const chunk = { address: "t3ev37Q2uL1sfTsiJQJiWJoFzQpDhmnUwYo", valueZat: 787_500_000_000 };
    const subsidy = subsidyAt(
      3_146_400,
      Array.from({ length: 10 }, () => chunk),
    );
    expect(subsidy).toMatchObject({
      newlyIssuedZat: 156_250_000,
      paidOutOfLockboxNotIssuedZat: 7_875_000_000_000,
    });
  });

  it("add nothing to a block older than the lockbox", () => {
    const block = { height: 2_726_399, fundingStreams: [] };
    expect(withSubsidy(block)).toBe(block);
  });
});
