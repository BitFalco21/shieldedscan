import type { LargestTx } from "@/domain/day-facts";
import { TIP_TIME } from "./ids";

/** Sample ranking: whole and fractional amounts, two of them equal, one from today. */
const SAMPLE: readonly [zat: number, daysAgo: number][] = [
  [35_747_830_210_000, 14],
  [23_807_674_056_525, 7],
  [20_892_091_493_445, 0],
  [20_892_091_493_445, 20],
];

export function getLargestTransactions(days: number, limit: number): LargestTx[] {
  return SAMPLE.filter(([, daysAgo]) => daysAgo < days)
    .slice(0, limit)
    .map(([zat, daysAgo], i) => ({
      txid: `${i + 1}`.repeat(64),
      zat,
      timestamp: TIP_TIME - daysAgo * 86_400,
    }));
}
