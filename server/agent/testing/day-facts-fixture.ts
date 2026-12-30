import { DAY_SECONDS } from "@/domain/time";
import type { LargestMeasure } from "@/domain/day-facts";
import type { BlockFactsAt, LargestWindow, OutputTypeDayRow, VersionDayRow } from "../../day-facts";

/** Three months of days to `nowMs`: July's longest gap is 1,033 s, and one hour has no block. */
export function dayFactsFixture(nowMs: number) {
  const today = Math.floor(nowMs / 1000 / DAY_SECONDS) * DAY_SECONDS;
  const facts = (start: number, i: number, blocks: number): BlockFactsAt => ({
    start,
    blocks,
    firstHeight: 3_300_000 + i * 1_152,
    lastHeight: 3_300_000 + i * 1_152 + blocks - 1,
    transparentTxs: blocks * 2 + (i % 5),
    mixedTxs: blocks,
    shieldedTxs: 500 + i,
    feesZat: blocks * 12_345,
    feeBlocks: blocks,
    intervals: blocks,
    sumSeconds: blocks * 75,
    longest: { seconds: i === 80 ? 1_033 : 600 + i, height: 3_300_010 + i * 1_152, ties: 1 },
    over600: 2,
    over1800: 0,
    over3600: 0,
  });
  const through = { countedThrough: Math.floor(nowMs / 1000) };
  const days = Array.from({ length: 92 }, (_, i) => today - (91 - i) * DAY_SECONDS);
  const tx = (rank: number, zec: number) => ({
    txid: `${rank}`.repeat(64),
    height: 3_390_000 - rank,
    timestamp: today - rank * DAY_SECONDS,
    kind: "mixed",
    valueZat: zec * 100_000_000,
  });
  return {
    blockDays: async () => days.map((d, i) => ({ ...facts(d, i, 1_152), day: d, ...through })),
    blockWindow: async (fromTs: number, toTs: number, seconds: number) => {
      const rows: BlockFactsAt[] = [];
      for (let t = fromTs, i = 0; t < toTs; t += seconds, i += 1) {
        if (i !== 3) rows.push(facts(t, i, seconds / 75));
      }
      return { rows, tip: Math.floor(nowMs / 1000), settledTo: Math.floor(nowMs / 1000) - 150 };
    },
    largest: async (_by: LargestMeasure, _from: string, _to: string, limit: number) =>
      ({
        rows: [tx(1, 20_000), tx(2, 7_698), tx(3, 3_145)].slice(0, limit + 1),
        bands: [
          { floorZat: 100_000_000, txs: 5_000 },
          { floorZat: 100_000_000_000, txs: 14 },
          { floorZat: 2_000_000_000_000, txs: 1 },
        ],
        newest: today,
        days: days.map((day) => ({ day, ...through })),
      }) satisfies LargestWindow,
    versionDays: async () =>
      days.flatMap((day): VersionDayRow[] => [
        { day, ...through, version: 4, kind: "transparent", txs: 700 },
        { day, ...through, version: 5, kind: "coinbase", txs: 200 },
        { day, ...through, version: 5, kind: "shielded", txs: 100 },
      ]),
    outputTypeDays: async () =>
      days.flatMap((day): OutputTypeDayRow[] => [
        { day, ...through, type: "nulldata", kind: "transparent", outputs: 7, txs: 7 },
        { day, ...through, type: "pubkeyhash", kind: "transparent", outputs: 1_993, txs: 700 },
      ]),
  };
}
