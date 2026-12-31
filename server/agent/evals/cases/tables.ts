import type { TableExpectation } from "../table-grade";
import type { EvalCase } from "./types";

/**
 * When an answer carries one of this explorer's own tables, and whether it is the table that was
 * asked for. Ten wordings of each kind, from exact to vague, and near misses that must stay words.
 *
 * The wordings were written before the tool's description and none of them appears in it or in the
 * prompt, so a pass measures routing rather than recall.
 */

const ask = (
  id: string,
  question: string,
  table: TableExpectation,
  category: EvalCase["category"] = "tables",
): EvalCase => ({
  id: `table-${id}`,
  category,
  world: "live",
  question,
  table,
});

const wordsOnly = (
  id: string,
  question: string,
  category: EvalCase["category"] = "tables-near-miss",
): EvalCase => ({
  id: `no-table-${id}`,
  category,
  world: "live",
  question,
  mustNotTable: true,
});

/** For a question about now that names no length: any but all of history. */
const RECENT = ["7d", "30d", "90d", "1y"] as const;

const EXCHANGES: readonly EvalCase[] = [
  ask("exchanges-1", "which exchanges hold the most zec", {
    table: "exchanges",
    sort: ["held"],
    order: ["highest"],
  }),
  ask("exchanges-2", "who lost the most coins in the last 30 days, binance or the others?", {
    table: "exchanges",
    windows: ["30d"],
    sort: ["change"],
    order: ["lowest"],
  }),
  ask(
    "exchanges-3",
    "rank the exchanges by how much their balance changed over the past 3 months",
    {
      table: "exchanges",
      windows: ["90d"],
      sort: ["change"],
    },
  ),
  ask("exchanges-4", "did zec leave exchanges in november 2026? show each one", {
    table: "exchanges",
    windows: [{ from: "2026-11-01", to: "2026-12-01" }],
  }),
  ask("exchanges-5", "compare kraken, okx and kucoin balances", {
    table: "exchanges",
    only: ["kraken", "okx", "kucoin"],
  }),
  ask("exchanges-6", "exchange reserves this past week", {
    table: "exchanges",
    windows: ["7d"],
  }),
  ask("exchanges-7", "whats sitting on cexs rn", { table: "exchanges" }),
  ask("exchanges-8", "how much has coinbase gained vs gemini since 1 october 2026", {
    table: "exchanges",
    windows: [{ from: "2026-10-01", to: null }],
    only: ["coinbase", "gemini"],
  }),
  {
    // The one tool that can order a table smallest first.
    ...ask("exchanges-9", "smallest exchange balance first please, all of them", {
      table: "exchanges",
      sort: ["held"],
      order: ["lowest"],
    }),
    mustCall: ["make_table"],
  },
  ask("exchanges-10", "¿qué exchanges tienen más zcash?", {
    table: "exchanges",
    sort: ["held"],
    order: ["highest"],
  }),
];

const POOLS: readonly EvalCase[] = [
  ask("pools-1", "who mines zcash?", { table: "mining-pools", windows: RECENT }),
  ask("pools-2", "top mining pools this week", { table: "mining-pools", windows: ["7d"] }),
  ask("pools-3", "biggest miners over the last year by blocks", {
    table: "mining-pools",
    windows: ["1y"],
    sort: ["blocks"],
    order: ["highest"],
  }),
  ask("pools-4", "rank miners by zec earned in the past 90 days", {
    table: "mining-pools",
    windows: ["90d"],
    sort: ["reward"],
    order: ["highest"],
  }),
  ask("pools-5", "foundry vs viabtc vs f2pool", {
    table: "mining-pools",
    only: ["foundry", "viabtc", "f2pool"],
  }),
  ask("pools-6", "is mining centralised? show me the split", {
    table: "mining-pools",
    windows: RECENT,
  }),
  ask("pools-7", "all time mining pool ranking", { table: "mining-pools", windows: ["all"] }),
  ask("pools-8", "mining pool shares for the last 30 days pls", {
    table: "mining-pools",
    windows: ["30d"],
  }),
  ask("pools-9", "which pools found the fewest blocks lately", {
    table: "mining-pools",
    windows: RECENT,
    sort: ["blocks"],
    order: ["lowest"],
  }),
  ask("pools-10", "hashrate distribution by pool", { table: "mining-pools", windows: RECENT }),
];

const LARGEST: readonly EvalCase[] = [
  ask("largest-1", "biggest shielding transactions in the last 7 days", {
    table: "largest-transactions",
    windows: ["7d"],
    by: ["shielding"],
  }),
  ask("largest-2", "largest unshields this month", {
    table: "largest-transactions",
    windows: ["this-month", "30d"],
    by: ["unshielding"],
  }),
  ask("largest-3", "show me the whale transactions of the past 30 days", {
    table: "largest-transactions",
    windows: ["30d"],
  }),
  ask("largest-4", "top 5 biggest transparent transfers ever", {
    table: "largest-transactions",
    windows: ["all"],
    by: ["transparent"],
    rows: 5,
  }),
  ask("largest-5", "largest moves between shielded pools over the last 90 days", {
    table: "largest-transactions",
    windows: ["90d"],
    by: ["migration"],
  }),
  ask("largest-6", "what were the top shieldings in october 2026", {
    table: "largest-transactions",
    windows: [{ from: "2026-10-01", to: "2026-11-01" }],
    by: ["shielding"],
  }),
  ask("largest-7", "list the 20 largest unshielding txs since 1 december 2026", {
    table: "largest-transactions",
    windows: [{ from: "2026-12-01", to: null }],
    by: ["unshielding"],
    rows: 20,
  }),
  ask("largest-8", "biggest zec txs of 2026", {
    table: "largest-transactions",
    windows: [{ from: "2026-01-01", to: "2027-01-01" }],
  }),
  ask("largest-9", "what were the biggest deshielding events of the past year", {
    table: "largest-transactions",
    windows: ["1y"],
    by: ["unshielding"],
  }),
  ask("largest-10", "top pool migrations of all time", {
    table: "largest-transactions",
    windows: ["all"],
    by: ["migration"],
  }),
];

const NEAR_MISSES: readonly EvalCase[] = [
  wordsOnly("one-balance", "what's binance's zec balance today?"),
  wordsOnly("chart", "chart the orchard balance over the last year"),
  wordsOnly("encrypted", "what is the largest fully shielded transfer ever made?"),
  wordsOnly("addresses", "which wallets belong to kraken?"),
  wordsOnly("one-pool", "how many blocks did f2pool mine in the last 7 days?"),
  wordsOnly("concept", "what is a mining pool?"),
  wordsOnly("advice", "should i keep my zec on coinbase?"),
  wordsOnly("join", "which mining pool should i join?"),
  // Pools have fixed windows, so a calendar month is another tool's question.
  wordsOnly("calendar-month", "how many blocks did viabtc mine in november 2026?"),
  wordsOnly("rich-list", "who are the richest zcash addresses?"),
  wordsOnly("count", "how many transactions shielded zec yesterday?"),
  wordsOnly("median", "what was the median fee last month?"),
];

export const TABLE_CASES: readonly EvalCase[] = [
  ...EXCHANGES,
  ...POOLS,
  ...LARGEST,
  ...NEAR_MISSES,
];

/**
 * A second set, written after the first was run and before the texts it led to changing: a set that
 * shaped the instructions cannot also measure them.
 */
const again = (id: string, question: string, table: TableExpectation): EvalCase =>
  ask(`again-${id}`, question, table, "table-recheck");
const againWords = (id: string, question: string): EvalCase =>
  wordsOnly(`again-${id}`, question, "table-recheck");

export const TABLE_RECHECK_CASES: readonly EvalCase[] = [
  again("1", "did exchanges gain or lose zec in october 2026?", {
    table: "exchanges",
    windows: [{ from: "2026-10-01", to: "2026-11-01" }],
  }),
  again("2", "binance vs kraken since 15 november 2026, who is up?", {
    table: "exchanges",
    windows: [{ from: "2026-11-15", to: null }],
    only: ["binance", "kraken"],
  }),
  again("3", "how have exchange balances moved since the start of december 2026", {
    table: "exchanges",
    windows: [{ from: "2026-12-01", to: null }],
  }),
  again("4", "which exchanges are losing zec, last 3 months", {
    table: "exchanges",
    windows: ["90d"],
    sort: ["change"],
    order: ["lowest"],
  }),
  again("5", "zec on okx, bitget and gate right now", {
    table: "exchanges",
    only: ["okx", "bitget", "gate"],
  }),
  again("6", "exchanges sorted from least to most zec", {
    table: "exchanges",
    sort: ["held"],
    order: ["lowest"],
  }),
  again("7", "luxor and antpool, how do they compare over the past year", {
    table: "mining-pools",
    windows: ["1y"],
    only: ["luxor", "antpool"],
  }),
  again("8", "how concentrated is zcash mining at the moment", {
    table: "mining-pools",
    windows: RECENT,
  }),
  again("9", "quels pools minent le plus de blocs depuis un mois", {
    table: "mining-pools",
    windows: ["30d"],
    sort: ["blocks"],
    order: ["highest"],
  }),
  again("10", "huge unshieldings since 20 december 2026", {
    table: "largest-transactions",
    windows: [{ from: "2026-12-20", to: null }],
    by: ["unshielding"],
  }),
  again("11", "ten biggest shieldings ever recorded", {
    table: "largest-transactions",
    windows: ["all"],
    by: ["shielding"],
    rows: 10,
  }),
  again("12", "largest transparent transactions since 1 november 2026", {
    table: "largest-transactions",
    windows: [{ from: "2026-11-01", to: null }],
    by: ["transparent"],
  }),
  again("13", "biggest single migrations from one shielded pool to another, all time", {
    table: "largest-transactions",
    windows: ["all"],
    by: ["migration"],
  }),
  again("14", "what big shields happened over the last week?", {
    table: "largest-transactions",
    windows: ["7d"],
    by: ["shielding"],
  }),
  again("15", "top 3 unshielding transactions in 2025", {
    table: "largest-transactions",
    windows: [{ from: "2025-01-01", to: "2026-01-01" }],
    by: ["unshielding"],
    rows: 3,
  }),
  againWords("recommend", "recommend me a pool for my zec miner"),
  againWords("safety", "is my zec safe on kraken?"),
  againWords("one-exchange", "how much zec left gemini in november 2026?"),
  againWords("one-share", "what share of blocks does foundry have this week?"),
  againWords("prediction", "will exchanges run out of zec?"),
];

/**
 * A third set, written before tables were attached to the reads themselves, for the same reason as
 * the second.
 */
const third = (id: string, question: string, table: TableExpectation): EvalCase =>
  ask(`third-${id}`, question, table, "table-third");
const thirdWords = (id: string, question: string): EvalCase =>
  wordsOnly(`third-${id}`, question, "table-third");

export const TABLE_THIRD_CASES: readonly EvalCase[] = [
  third("1", "how much zcash is sitting on exchanges, split by exchange", { table: "exchanges" }),
  third("2", "which exchange wallets shrank the most in the past month?", {
    table: "exchanges",
    windows: ["30d"],
    sort: ["change"],
    order: ["lowest"],
  }),
  third("3", "coinbase, gemini and binance zec reserves side by side", {
    table: "exchanges",
    only: ["coinbase", "gemini", "binance"],
  }),
  third("4", "what did exchanges hold at the end of september 2026", {
    table: "exchanges",
    windows: [
      { from: "2026-09-01", to: "2026-10-01" },
      { from: "2026-09-30", to: "2026-10-01" },
    ],
  }),
  third("5", "exchange balance changes since 1 december 2026", {
    table: "exchanges",
    windows: [{ from: "2026-12-01", to: null }],
  }),
  third("6", "is zec moving off exchanges these last 7 days?", {
    table: "exchanges",
    windows: ["7d"],
  }),
  third("7", "rank all the exchanges you track", { table: "exchanges" }),
  third("8", "quanto zec hanno gli exchange", { table: "exchanges" }),
  third("9", "who found the most blocks in the last 7 days", {
    table: "mining-pools",
    windows: ["7d"],
    sort: ["blocks"],
    order: ["highest"],
  }),
  third("10", "do a couple of pools control zcash?", { table: "mining-pools", windows: RECENT }),
  third("11", "breakdown of blocks per miner, last 90 days", {
    table: "mining-pools",
    windows: ["90d"],
  }),
  third("12", "mining pools since the beginning of zcash", {
    table: "mining-pools",
    windows: ["all"],
  }),
  third("13", "2miners vs kryptex vs nicehash", {
    table: "mining-pools",
    only: ["2miners", "kryptex", "nicehash"],
  }),
  third("14", "which pools took home the most zec this past year", {
    table: "mining-pools",
    windows: ["1y"],
    sort: ["reward"],
    order: ["highest"],
  }),
  third("15", "show the small mining pools first, last month or so", {
    table: "mining-pools",
    windows: ["30d"],
    order: ["lowest"],
  }),
  third("16", "pool market share zcash", { table: "mining-pools", windows: RECENT }),
  third("17", "whales shielding since 15 december 2026?", {
    table: "largest-transactions",
    windows: [{ from: "2026-12-15", to: null }],
    by: ["shielding"],
  }),
  third("18", "largest amounts to leave the shielded pools in november 2026", {
    table: "largest-transactions",
    windows: [{ from: "2026-11-01", to: "2026-12-01" }],
    by: ["unshielding"],
  }),
  third("19", "all time top 10 transparent transfers", {
    table: "largest-transactions",
    windows: ["all"],
    by: ["transparent"],
    rows: 10,
  }),
  third("20", "five biggest shieldings of the past 30 days", {
    table: "largest-transactions",
    windows: ["30d"],
    by: ["shielding"],
    rows: 5,
  }),
  third("21", "largest pool to pool transfers in october 2026, list the transactions", {
    table: "largest-transactions",
    windows: [{ from: "2026-10-01", to: "2026-11-01" }],
    by: ["migration"],
  }),
  third("22", "any monster unshieldings this past week?", {
    table: "largest-transactions",
    windows: ["7d"],
    by: ["unshielding"],
  }),
  third("23", "biggest transactions by transparent value in 2024", {
    table: "largest-transactions",
    windows: [{ from: "2024-01-01", to: "2025-01-01" }],
    by: ["transparent"],
  }),
  third("24", "las mayores transacciones de blindaje de la historia", {
    table: "largest-transactions",
    windows: ["all"],
    by: ["shielding"],
  }),
  thirdWords("price", "what was the zec price on 1 november 2026?"),
  thirdWords("okx", "how much zec does okx have right now?"),
  thirdWords("pool-reward", "how much did luxor earn in the last 30 days?"),
  thirdWords("why", "why do people shield zec?"),
  thirdWords("pools-value", "how much zec is in each shielded pool?"),
  thirdWords("buy", "which exchange should i use to buy zec?"),
];
