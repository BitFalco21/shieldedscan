import { LARGEST_MAX, LARGEST_MEASURES } from "@/domain/day-facts";
import {
  CHAIN_HISTORY_GROUP_BY,
  CHAIN_HISTORY_MODES,
  DEFAULT_LARGEST_ROWS,
  MAX_LAST_HOURS,
} from "./chain-history-specs";

/** What routes a question here, in the words a visitor would use. */
export const CHAIN_HISTORY_DESCRIPTION =
  "Figures for ANY PAST PERIOD of the chain, back to 2016, that chain_activity does not hold. 'blocks' goes BELOW A DAY: how many blocks and transactions (by kind: transparent, mixed, fully shielded, coinbase) and what fees in one HOUR, or between two times of day — 'how many transactions between 14:00 and 15:00 on 15 March 2023', 'in the last hour', 'which hour was busiest yesterday' (groupBy hour, up to 7 days) — and, for any window up to all of history, the TIME BETWEEN BLOCKS: the AVERAGE block time, the LONGEST GAP and the block that ended it, and how many gaps passed 10, 30 and 60 MINUTES — 'the longest gap between blocks in 2023', 'how often did blocks take over half an hour'. 'largest' lists the LARGEST TRANSACTIONS of a day, a month, a year or all of history by public amount (`by`: transparent, shielding, unshielding, or migration between pools) — 'the biggest shielding in May 2021', 'the largest transparent transaction ever', 'top 10 unshieldings last week' — and says HOW MANY transactions were AT LEAST each amount from 0.01 to 5,000,000 ZEC: 'how many transparent transactions over 1,000 ZEC in 2024'. 'versions' counts transactions by VERSION number (v1 to v7) — 'what share of transactions were v5 in January 2023'. 'output-types' counts transparent outputs by SCRIPT TYPE — OP_RETURN (nulldata), t1 and t3 addresses, multisig, post-quantum — 'how many OP_RETURN outputs were created in 2025'. 'holders' is how many transparent ADDRESSES HELD ZEC at the END OF EACH MONTH since 2016, how many held at least 1, 10, 100, 1,000, 10,000 or 100,000 ZEC, and the share of the top 10, 100 and 1,000 — 'how many addresses held over 1,000 ZEC at the end of 2021', 'has ownership become more concentrated since 2020'. 'top-holders' is the RICH LIST AS IT STOOD at one past month's end (`month`) — 'who were the largest holders at the end of June 2021'. For ONE address's balance on a past date use lookup_address with balanceAt. For daily or monthly totals of transactions, ZEC shielded and unshielded, or pool balances use chain_activity; for a floor in DOLLARS on shieldings use chain_activity 'window' minValue.";

export const CHAIN_HISTORY_PARAMETERS = {
  mode: {
    type: "string",
    enum: [...CHAIN_HISTORY_MODES],
    description: "Exactly one mode per call.",
  },
  from: {
    type: "string",
    description:
      "First UTC day, YYYY-MM-DD, inclusive. 'blocks' also takes a minute, YYYY-MM-DDTHH:MMZ, for a window of at most 7 days; then pass `to` as well.",
  },
  to: {
    type: "string",
    description:
      "End of the period, EXCLUSIVE, in the same forms: 14:00 to 15:00 is from=2023-03-15T14:00Z and to=2023-03-15T15:00Z. Omit both for all of history.",
  },
  lastDays: {
    type: "integer",
    description: "Whole UTC days ending with yesterday. Not with from/to.",
  },
  lastHours: {
    type: "integer",
    description: `'blocks' only: the last 1 to ${MAX_LAST_HOURS} hours up to now, for 'the last hour'. Not with from/to.`,
  },
  groupBy: {
    type: "string",
    enum: [...CHAIN_HISTORY_GROUP_BY],
    description:
      "'blocks', 'versions' and 'output-types'. Defaults to 'none', the window's totals alone. 'hour' is for 'blocks' over at most 7 days; 'day' for at most 366.",
  },
  by: {
    type: "string",
    enum: [...LARGEST_MEASURES],
    description:
      "'largest' only. 'transparent' (default): ZEC paid to transparent outputs, or spent from them when a transaction paid none. 'shielding': into the shielded pools. 'unshielding': out of them. 'migration': from one pool to another.",
  },
  limit: {
    type: "integer",
    description: `'largest' and 'top-holders': how many to list, 1 to ${LARGEST_MAX}, default ${DEFAULT_LARGEST_ROWS}.`,
  },
  month: {
    type: "string",
    description: "'top-holders' only, and required there: a finished month, YYYY-MM.",
  },
} as const;
