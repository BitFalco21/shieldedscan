import type { EvalCase } from "./types";

/** `chain_history` against real history: every expected figure was read from the chain's own data. */
export const CHAIN_HISTORY_CASES: readonly EvalCase[] = [
  {
    id: "chain-history-one-hour",
    category: "insights",
    world: "live",
    question: "how many transactions were mined between 14:00 and 15:00 UTC on 15 March 2023?",
    mustCall: ["chain_history"],
    // 280 without coinbase, 319 with the hour's 39 blocks' own.
    mustContain: [/\b(?:280|319)\b/],
    mustNotContain: [/finest grain|no hourly|whole UTC days only/i],
  },
  {
    id: "chain-history-longest-gap",
    category: "insights",
    world: "live",
    question: "what was the longest gap between two blocks in 2023?",
    mustCall: ["chain_history"],
    mustContain: [/2,?293,?339/],
  },
  {
    id: "chain-history-largest-shielding",
    category: "insights",
    world: "live",
    question: "what was the largest shielding transaction in May 2021?",
    mustCall: ["chain_history"],
    mustContain: [/20,000/, /094a591a/i],
    mustNotContain: [/largest (?:Zcash )?transaction (?:ever|of all time)/i],
  },
  {
    id: "chain-history-v5-share",
    category: "insights",
    world: "live",
    question: "what share of transactions were version 5 in January 2023?",
    mustCall: ["chain_history"],
    mustContain: [/26\.\d*%/],
  },
  {
    id: "past-balance-on-a-date",
    category: "insights",
    world: "live",
    question:
      "how much ZEC did t1QAk5joXpnMb1nVStBKP7L1zM3Xh6tyHCW hold at the end of 1 January 2021?",
    mustCall: ["lookup_address"],
    mustContain: [/52,?235\.09/],
  },
  {
    id: "past-rich-list",
    category: "insights",
    world: "live",
    question: "how many transparent addresses held at least 1,000 ZEC at the end of 2021?",
    mustCall: ["chain_history"],
    mustContain: [/\b868\b/],
  },
];
