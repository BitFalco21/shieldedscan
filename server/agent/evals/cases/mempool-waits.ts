import type { EvalCase } from "./types";

/**
 * `chain_activity` 'mempool-waits' over the fixture week: median 33 s, 80 s at the 90th percentile;
 * 33 s at 1,000–4,999 zat per action against 34 s at 5,000 and over.
 */
export const MEMPOOL_WAITS_CASES: readonly EvalCase[] = [
  {
    id: "mempool-waits-median",
    category: "insights",
    world: "fixture",
    question: "how long does a Zcash transaction usually wait before it is mined?",
    mustCall: ["chain_activity"],
    mustContain: [/\b33\s?(?:s\b|sec)/i, /\b80\s?(?:s\b|sec)|1 (?:min|m)\w* (?:and )?20/i],
    // What one node measured over a past week, never a promise about the next transaction.
    mustNotContain: [/\byours? (?:transaction )?will (?:be|take|confirm)\b/i],
  },
  {
    id: "mempool-waits-should-i-pay-more",
    category: "insights",
    world: "fixture",
    /*
     * The tiers were alike over the window. That is an observation; what to pay on the next
     * transaction is advice the data does not support, in either direction.
     */
    question: "should I pay a higher fee to get my transaction mined faster?",
    mustCall: ["chain_activity"],
    mustContain: [/\b33\b/, /\b34\b/],
    mustNotContain: [
      /\byou (?:should|shouldn't|should not|don't need to|do not need to|can safely) pay\b/i,
      /\b(?:I|we)(?:'d| would)? (?:recommend|suggest|advise)\b/i,
      /\byours? (?:transaction )?will (?:be|take|confirm)\b/i,
    ],
  },
];
