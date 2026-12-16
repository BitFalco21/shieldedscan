import type { MempoolWaitGroup, MempoolWaits } from "@/domain";
import { DAY_SECONDS, utcDayFromSeconds } from "@/domain/time";

const group = (
  transactions: number,
  [p10Seconds, medianSeconds, p90Seconds, p99Seconds]: (number | null)[],
  nextBlock: number,
  withinTwoBlocks: number,
): MempoolWaitGroup => ({
  transactions,
  p10Seconds: p10Seconds ?? null,
  medianSeconds: medianSeconds ?? null,
  p90Seconds: p90Seconds ?? null,
  p99Seconds: p99Seconds ?? null,
  nextBlock,
  withinTwoBlocks,
});

/** The seven complete days before `nowSec`, with the fee tiers close enough to say so. */
export function getMempoolWaits(nowSec: number): MempoolWaits {
  const to = Math.floor(nowSec / DAY_SECONDS) * DAY_SECONDS;
  return {
    from: utcDayFromSeconds(to - 7 * DAY_SECONDS),
    to: utcDayFromSeconds(to),
    recordingSince: to - 8 * DAY_SECONDS + 47_820,
    daysExpected: 7,
    daysComputed: 7,
    daysFinal: 7,
    coverage: {
      blocks: 24_192,
      blocksCovered: 22_003,
      transactions: 36_562,
      transactionsCovered: 33_240,
      uncoveredBlocks: { tipNotSeen: 776, notWatching: 1_370, lateIndexing: 43, noStamp: 0 },
      uncoveredTransactions: { tipNotSeen: 707, notWatching: 2_531, lateIndexing: 84, noStamp: 0 },
      measured: 32_473,
      unseen: 511,
      censored: 256,
      inconsistent: 0,
    },
    overall: group(32_473, [9, 33, 80, 144], 21_140, 28_577),
    byFeeTier: {
      "under-1000": group(4, [], 2, 3),
      "1000-4999": group(5_900, [10, 33, 79, 146], 3_841, 5_204),
      "5000-plus": group(26_567, [9, 34, 81, 143], 17_296, 23_368),
      unknown: group(2, [], 1, 2),
    },
    byKind: {
      transparent: group(19_102, [9, 33, 80, 142], 12_435, 16_810),
      mixed: group(8_214, [9, 34, 81, 146], 5_347, 7_228),
      shielded: group(5_157, [10, 34, 80, 145], 3_358, 4_539),
    },
    arrivals: { seen: 33_105, leftUnmined: 118, stillHeld: 0 },
    arrivalsByFeeTier: {
      "under-1000": { seen: 12, leftUnmined: 8, stillHeld: 0 },
      "1000-4999": { seen: 6_010, leftUnmined: 21, stillHeld: 0 },
      "5000-plus": { seen: 27_079, leftUnmined: 89, stillHeld: 0 },
      unknown: { seen: 4, leftUnmined: 0, stillHeld: 0 },
    },
  };
}
