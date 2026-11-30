import { describe, expect, it } from "vitest";
import { NU7_HEIGHT } from "../halving";
import {
  groupMiners,
  groupMinersByPool,
  MINER_SUBSIDY_BEFORE_NU7_ZAT,
  minerFeeSharePct,
  minersWindowDays,
  minersWindowFromMining,
  minerValueUsd,
  nu7PeriodIndex,
  parseMinersWindow,
  seriesSharePct,
  seriesTransparent,
  type MinerAddressRow,
  type MinerSeries,
  type MinersOverview,
} from "../miners";

const NOON_6_NOV = Date.UTC(2026, 10, 6, 12) / 1000;
const parts = { closedUsd: 0, unpricedZat: 0, todayZat: 0 };

const row = (over: Partial<MinerAddressRow>): MinerAddressRow => ({
  address: "t1Some",
  miningPool: null,
  blocks: 1,
  rewardZat: 100_000_000,
  feeZat: 0,
  firstHeight: 1,
  lastHeight: 1,
  usd: parts,
  ...over,
});

describe("windows", () => {
  it("opens every window, 1Y and ALL included, since the NU6.1 row's repair", () => {
    expect(parseMinersWindow("7d")).toBe("7d");
    expect(parseMinersWindow("90d")).toBe("90d");
    expect(parseMinersWindow("1y")).toBe("1y");
    expect(parseMinersWindow("all")).toBe("all");
    expect(parseMinersWindow("nonsense")).toBe("30d");
    expect(parseMinersWindow(undefined)).toBe("30d");
  });

  it("are whole UTC days ending today, today included", () => {
    expect(minersWindowDays("7d", NOON_6_NOV)).toEqual({
      fromDay: "2026-10-31",
      toDay: "2026-11-06",
    });
    expect(minersWindowDays("30d", NOON_6_NOV).fromDay).toBe("2026-10-08");
    // One second before midnight is still the 6th; midnight is the 7th.
    expect(minersWindowDays("7d", Date.UTC(2026, 10, 7) / 1000 - 1).toDay).toBe("2026-11-06");
    expect(minersWindowDays("7d", Date.UTC(2026, 10, 7) / 1000).toDay).toBe("2026-11-07");
  });

  it("reach back a year for 1Y and to the first day for ALL", () => {
    expect(minersWindowDays("1y", NOON_6_NOV).fromDay).toBe("2025-11-07");
    expect(minersWindowDays("all", NOON_6_NOV).fromDay).toBe("1970-01-01");
  });

  it("map /mining's windows: rolling and absent ones to 7D, the others to themselves", () => {
    expect(minersWindowFromMining(undefined)).toBe("7d");
    expect(minersWindowFromMining("24h")).toBe("7d");
    expect(minersWindowFromMining("3d")).toBe("7d");
    expect(minersWindowFromMining("7d")).toBe("7d");
    expect(minersWindowFromMining("90d")).toBe("90d");
    expect(minersWindowFromMining("1y")).toBe("1y");
    expect(minersWindowFromMining("nonsense")).toBe("30d");
  });
});

describe("minerValueUsd", () => {
  it("adds closed days at their close to today at the live price", () => {
    const v = minerValueUsd(
      300_000_000,
      { closedUsd: 800, unpricedZat: 0, todayZat: 100_000_000 },
      500,
    );
    expect(v).toEqual({ usd: 1_300, floor: false });
  });

  it("is a floor when some day had no close, never priced at 0", () => {
    const v = minerValueUsd(
      300_000_000,
      { closedUsd: 800, unpricedZat: 100_000_000, todayZat: 0 },
      500,
    );
    expect(v).toEqual({ usd: 800, floor: true });
  });

  it("is null when the reward is unknown, or today has reward and no live price", () => {
    expect(minerValueUsd(null, parts, 500)).toBeNull();
    expect(minerValueUsd(1, { ...parts, todayZat: 1 }, null)).toBeNull();
    // No reward today: the live price is not needed.
    expect(minerValueUsd(1, { ...parts, closedUsd: 3 }, null)).toEqual({ usd: 3, floor: false });
  });
});

describe("groupMinersByPool", () => {
  it("sums only labelled rows by pool, largest first, and keeps unknown ids apart", () => {
    const g = groupMinersByPool([
      row({ address: "a", miningPool: "viabtc", blocks: 5 }),
      row({ address: "b", miningPool: "foundry", blocks: 7 }),
      row({ address: "c", miningPool: "viabtc", blocks: 4, rewardZat: null }),
      row({ address: "d", miningPool: "not-a-pool", blocks: 9 }),
    ]);
    expect(g.pools.map((p) => [p.pool.id, p.blocks, p.addresses.map((a) => a.address)])).toEqual([
      ["viabtc", 9, ["a", "c"]],
      ["foundry", 7, ["b"]],
    ]);
    // One unknown reward makes the pool's sum unknown, never a partial total.
    expect(g.pools[0]!.rewardZat).toBeNull();
    expect(g.strays.map((s) => s.address)).toEqual(["d"]);
  });

  it("never puts an unlabelled address in a pool", () => {
    const g = groupMinersByPool([row({ address: "x", miningPool: null })]);
    expect(g.pools).toEqual([]);
    expect(g.strays.map((s) => s.address)).toEqual(["x"]);
  });
});

describe("groupMiners", () => {
  const shieldedRow = (miningPool: string, blocks: number, rewardZat: number | null) => ({
    miningPool,
    blocks,
    rewardZat,
    feeZat: blocks,
    firstHeight: 1,
    lastHeight: 2,
    usd: { closedUsd: blocks, unpricedZat: 0, todayZat: 0 },
  });
  const overview = (over: Partial<MinersOverview>): MinersOverview => ({
    window: "7d",
    fromDay: "2026-11-01",
    toDay: "2026-11-07",
    fromHeight: 1,
    toHeight: 2,
    daysComputed: 7,
    daysExpected: 7,
    blocks: 100,
    unrecordedBlocks: 0,
    shieldedBlocks: 30,
    shielded: { rewardZat: 3_000, feeZat: 30, usd: { closedUsd: 30, unpricedZat: 0, todayZat: 0 } },
    shieldedPools: [shieldedRow("sluicey", 12, 1_200), shieldedRow("zec-mining-pool", 5, 500)],
    noAddressBlocks: 0,
    transparent: { blocks: 70, addresses: 2, rewardZat: 7_000, feeZat: 0, usd: parts },
    unattributed: {
      blocks: 60,
      addresses: 1,
      rewardZat: 6_000,
      feeZat: 0,
      usd: parts,
      largest: [],
    },
    labelled: [row({ address: "z", miningPool: "zec-mining-pool", blocks: 10, rewardZat: 1_000 })],
    topBlocks: { top1: 60, top3: 70, top10: 70 },
    registry: [],
    ...over,
  });

  it("adds a pool's marker-named shielded coinbases to it, and leaves only the rest unnamed", () => {
    const g = groupMiners(overview({}));
    const by = Object.fromEntries(g.pools.map((p) => [p.pool.id, p]));
    // A marker-only pool: no address, every block shielded.
    expect(by.sluicey).toMatchObject({ blocks: 12, rewardZat: 1_200, shieldedBlocks: 12 });
    expect(by.sluicey!.addresses).toEqual([]);
    // A mixed pool: its address and its shielded coinbases, the shielded part said apart.
    expect(by["zec-mining-pool"]).toMatchObject({
      blocks: 15,
      rewardZat: 1_500,
      shieldedBlocks: 5,
      shieldedRewardZat: 500,
    });
    expect(g.unnamedShielded).toEqual({
      blocks: 13,
      rewardZat: 1_300,
      feeZat: 13,
      usd: { closedUsd: 13, unpricedZat: 0, todayZat: 0 },
    });
    // The pool partition: pools, unattributed and the unnamed rest make every block.
    const pooled = g.pools.reduce((s, p) => s + p.blocks, 0);
    expect(pooled + 60 + g.unnamedShielded.blocks).toBe(100);
  });

  it("leaves a shielded row under an unknown pool id unnamed, never in a pool", () => {
    const g = groupMiners(overview({ shieldedPools: [shieldedRow("not-a-pool", 12, 1_200)] }));
    expect(g.pools.map((p) => p.pool.id)).toEqual(["zec-mining-pool"]);
    expect(g.unnamedShielded.blocks).toBe(30);
  });

  it("states no unnamed reward when the total or a named part is not known", () => {
    expect(
      groupMiners(overview({ shieldedPools: [shieldedRow("sluicey", 12, null)] })).unnamedShielded
        .rewardZat,
    ).toBeNull();
    expect(groupMiners(overview({ shielded: undefined })).unnamedShielded.rewardZat).toBeNull();
  });

  it("names nothing from an API that predates the markers", () => {
    const g = groupMiners(overview({ shieldedPools: undefined }));
    expect(g.unnamedShielded.blocks).toBe(30);
    expect(g.pools.find((p) => p.pool.id === "zec-mining-pool")!.shieldedBlocks).toBe(0);
  });
});

const SERIES: MinerSeries = {
  interval: "day",
  fromDay: "2026-11-05",
  toDay: "2026-11-06",
  periods: [
    {
      period: "2026-11-05",
      blocks: 10,
      firstHeight: NU7_HEIGHT - 10,
      lastHeight: NU7_HEIGHT - 1,
      partial: false,
    },
    {
      period: "2026-11-06",
      blocks: 21,
      firstHeight: NU7_HEIGHT,
      lastHeight: NU7_HEIGHT + 20,
      partial: true,
    },
  ],
  points: [
    { period: "2026-11-05", group: "viabtc", blocks: 6, rewardZat: 600, feeZat: 6 },
    { period: "2026-11-05", group: "shielded", blocks: 4, rewardZat: null, feeZat: 40 },
    { period: "2026-11-06", group: "viabtc", blocks: 20, rewardZat: 800, feeZat: null },
  ],
};

describe("series", () => {
  it("shares name the period's blocks, unrecorded ones included", () => {
    expect(seriesSharePct(SERIES, "viabtc")).toEqual([60, (100 * 20) / 21]);
    expect(seriesSharePct(SERIES, "foundry")).toEqual([0, 0]);
  });

  it("sums transparent payouts only: a shielded coinbase's fees never join a miner's income", () => {
    expect(seriesTransparent(SERIES)).toEqual([
      { period: "2026-11-05", blocks: 6, rewardZat: 600, feeZat: 6 },
      { period: "2026-11-06", blocks: 20, rewardZat: 800, feeZat: null },
    ]);
  });

  it("takes a pool's marker-named shielded coinbases out of its transparent payouts", () => {
    const marked: MinerSeries = {
      ...SERIES,
      points: [
        ...SERIES.points,
        {
          period: "2026-11-05",
          group: "sluicey",
          blocks: 3,
          rewardZat: 300,
          feeZat: 3,
          shieldedBlocks: 3,
          shieldedRewardZat: 300,
          shieldedFeeZat: 3,
        },
        {
          period: "2026-11-06",
          group: "zec-mining-pool",
          blocks: 5,
          rewardZat: null,
          feeZat: 5,
          shieldedBlocks: 2,
          shieldedRewardZat: null,
          shieldedFeeZat: 2,
        },
      ],
    };
    expect(seriesTransparent(marked)).toEqual([
      { period: "2026-11-05", blocks: 6, rewardZat: 600, feeZat: 6 },
      { period: "2026-11-06", blocks: 23, rewardZat: null, feeZat: null },
    ]);
  });

  it("finds the period holding NU7's first block", () => {
    expect(nu7PeriodIndex(SERIES)).toBe(1);
  });
});

describe("at the tip", () => {
  it("states the miner's fee share and the pre-NU7 subsidy from the consensus rules", () => {
    expect(minerFeeSharePct(NU7_HEIGHT - 1)).toBe(100);
    expect(minerFeeSharePct(NU7_HEIGHT)).toBe(40);
    expect(MINER_SUBSIDY_BEFORE_NU7_ZAT).toBe(125_000_000);
  });
});
