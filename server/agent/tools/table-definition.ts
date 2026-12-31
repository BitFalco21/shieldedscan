import {
  EXCHANGES,
  EXCHANGE_SORTS,
  MINING_POOL_IDS,
  POOL_SORTS,
  TABLE_KINDS,
  TABLE_ORDERS,
  TABLE_RANGES,
} from "@/domain";
import { LARGEST_MAX, LARGEST_MEASURES } from "@/domain/day-facts";
import { MAX_ONLY } from "./table-args";

/**
 * `make_table`'s description and parameters: closed lists and days, never a figure, a title or a
 * row. Which parameter each table takes is in the descriptions; the server refuses a wrong one by
 * name.
 */

export const MAKE_TABLE_DESCRIPTION =
  // It must say that it replaces the lookup: `chain_activity` returns the same figures, and reading
  // both costs the reader a round.
  "Show the reader a TABLE beneath your answer, read and drawn by this explorer, and get the same rows back for your sentence. Use it whenever the answer is SEVERAL exchanges, SEVERAL mining pools or SEVERAL of the largest transactions side by side: a ranking, a split, a comparison, a list. It REPLACES chain_activity 'exchange-reserves' and 'mining-pools' and chain_history 'largest' for those: call this alone, once. Tables: 'exchanges' = transparent ZEC on each exchange's labelled addresses, with its change over the window; 'mining-pools' = blocks, share and reward per pool; 'largest-transactions' = the largest by one public amount. NOT for one exchange, one pool or one figure (a sentence, from chain_activity), an exchange's addresses, the richest addresses, or a trend over time (make_chart). You choose only which table; you never supply a number.";

const word = (values: readonly string[], description: string) => ({
  type: "string",
  enum: [...values],
  description,
});

export const MAKE_TABLE_PARAMETERS = {
  table: word(TABLE_KINDS, "Which table."),
  range: word(
    TABLE_RANGES,
    "The last 7, 30, 90 or 365 UTC days counting today, or all of history. Exchanges and mining pools default to 30d. For mining-pools the only way to choose a period.",
  ),
  from: {
    type: "string",
    description:
      "exchanges or largest-transactions: first UTC day, YYYY-MM-DD, instead of range. largest-transactions needs range or from.",
  },
  to: {
    type: "string",
    description: "End of the window, YYYY-MM-DD, EXCLUSIVE. Only with from; omit to run to today.",
  },
  by: word(
    LARGEST_MEASURES,
    "largest-transactions, required: transparent = paid to transparent outputs, change included, or spent from them when it paid none; shielding = into the pools; unshielding = out of them; migration = between two pools.",
  ),
  sort: word(
    [...EXCHANGE_SORTS, ...POOL_SORTS],
    "exchanges: held (default) or change, which is signed, so lowest puts the largest fall first. mining-pools: blocks (default) or reward.",
  ),
  order: word(TABLE_ORDERS, "Which end comes first; highest by default."),
  only: {
    type: "array",
    items: { type: "string", enum: [...EXCHANGES, ...MINING_POOL_IDS] },
    description: `The exchanges, or the mining pools, the reader named, up to ${MAX_ONLY}. Omit for all of them.`,
  },
  rows: {
    type: "integer",
    description: `largest-transactions only: how many, 1 to ${LARGEST_MAX}, 10 by default. The other tables always show every row.`,
  },
} as const;
