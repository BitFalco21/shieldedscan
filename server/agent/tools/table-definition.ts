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
import type { ToolName } from "./names";
import { MAX_ONLY } from "./table-args";

/**
 * `make_table`'s description and parameters: closed lists and days, never a figure, a title or a
 * row. Which parameter each table takes is in the descriptions; the server refuses a wrong one by
 * name.
 */

export const MAKE_TABLE_DESCRIPTION =
  // It must say that it replaces the lookup: the tools it replaces return the same figures, and
  // reading both costs the reader a round.
  "Show the reader a TABLE beneath your answer, read by this explorer, and get its rows for your sentence. Use it whenever the answer is SEVERAL exchanges, mining pools or largest transactions side by side — a ranking, a split, a list, a comparison of two named ones, how much each rose or fell. Call it FIRST and alone: it replaces chain_activity 'exchange-reserves' and 'mining-pools' and chain_history 'largest'. NOT for one exchange, one pool or one figure, addresses, a question you decline (advice, a forecast), or a trend over time (make_chart). You never supply a number.";

const word = (values: readonly string[], description: string) => ({
  type: "string",
  enum: [...values],
  description,
});

export const MAKE_TABLE_PARAMETERS = {
  table: word(
    TABLE_KINDS,
    "exchanges = transparent ZEC on each one's labelled addresses, and its change over the window; mining-pools = blocks, share and reward; largest-transactions = by one public amount.",
  ),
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
    description:
      "End of the window, YYYY-MM-DD, EXCLUSIVE. Only with from. Omit it to run to today, today included, as 'since' a day does.",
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

/**
 * Said first in the description of each tool `make_table` replaces for several rows, and only where
 * it is offered: those descriptions claim the same questions.
 */
export const TABLE_INSTEAD: Readonly<Partial<Record<ToolName, string>>> = {
  chain_activity: "Several exchanges or mining pools side by side: use make_table INSTEAD. ",
  chain_history: "A list of the largest transactions: use make_table INSTEAD. ",
};
