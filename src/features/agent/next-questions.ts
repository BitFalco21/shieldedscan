import type { PlottedChart, ShownTable } from "@/domain";
import type { Exchange } from "./exchange";
import { START_CARDS, START_WINDOW_DAYS, type StartCardId } from "./start-questions";

/**
 * What a settled answer offers to ask next: up to three questions near the one just answered.
 *
 * Chosen here from what the answer was built with (its tables, its charts, the pages it cites), not
 * written by the model, so offering them costs nothing. A new one is asked of the live agent before it
 * joins the list: one it answers with a page of raw rows does not belong here. None ever carries an
 * address or a transaction id, which may be the reader's own: those are typed, never sent by a button.
 */

export const MAX_NEXT_QUESTIONS = 3;

const card = (id: StartCardId): string => START_CARDS.find((c) => c.id === id)!.question;

const Q = {
  exchangesHeld: card("exchanges"),
  exchangesChanged: `which exchanges gained or lost the most ZEC in the last ${START_WINDOW_DAYS} days?`,
  shieldingByDay: "how much ZEC was shielded and unshielded each day over the last 90 days?",
  poolsOverTime: card("pool-balances"),
  shieldedNow: card("shielded-now"),
  ironwood: "what is Ironwood?",
  largest: card("largest"),
  txKinds: "how have shielded and transparent transactions changed over the last year?",
  typicalFee: "what does a typical transaction cost, and why?",
  medianFee: "how have median fees changed over the last year, by kind of transaction?",
  poolsByBlocks: card("mining-pools"),
  poolsByReward: `which mining pools earned the most ZEC in the last ${START_WINDOW_DAYS} days?`,
  difficulty: "how has mining difficulty changed over the last year?",
  halvingNext: "when is the next halving, and what changes?",
  halvingPrices: card("halving-prices"),
  priceYear: "how has the ZEC price moved over the last year?",
  chains: "which chains move the most ZEC in and out of Zcash?",
} as const;

/** Every question that can be offered, so a test can hold the list to its rules. */
export const NEXT_QUESTIONS: readonly string[] = Object.values(Q);

function afterTable(table: ShownTable): readonly string[] {
  switch (table.kind) {
    case "exchanges":
      return [
        table.request.sort === "held" ? Q.exchangesChanged : Q.exchangesHeld,
        Q.largest,
        Q.shieldedNow,
        Q.priceYear,
      ];
    case "mining-pools":
      return [
        table.request.sort === "blocks" ? Q.poolsByReward : Q.poolsByBlocks,
        Q.difficulty,
        Q.halvingNext,
      ];
    case "largest-transactions":
      return [Q.txKinds, Q.exchangesHeld, Q.typicalFee];
  }
}

/** Charts on one answer share a measure, so its first series says what it is about. */
function afterChart(chart: PlottedChart): readonly string[] {
  const spec = chart.series[0]?.spec;
  switch (spec?.family) {
    case "pool":
    case "supply":
      return [Q.shieldedNow, Q.shieldingByDay, Q.ironwood, Q.txKinds];
    case "shielding":
      return [Q.poolsOverTime, Q.shieldedNow, Q.txKinds];
    case "transactions":
      return [Q.medianFee, Q.poolsOverTime, Q.largest];
    case "fees":
      return [Q.typicalFee, Q.txKinds, Q.largest];
    case "mining":
      return [Q.poolsByBlocks, Q.poolsByReward, Q.halvingNext];
    case "price":
      return [Q.halvingPrices, Q.exchangesHeld, Q.chains];
    case "crosschain":
      return [Q.chains, Q.exchangesHeld, Q.priceYear];
    case "network":
    case undefined:
      return [];
  }
}

/** The explorer's pages an answer cites, by the start of their path. */
const AFTER_PAGE: readonly (readonly [string, readonly string[]])[] = [
  ["/tx/", [Q.largest, Q.typicalFee, Q.txKinds]],
  ["/address/", [Q.exchangesHeld, Q.largest, Q.txKinds]],
  ["/block/", [Q.poolsByBlocks, Q.largest, Q.halvingNext]],
  ["/miners", [Q.poolsByBlocks, Q.difficulty, Q.halvingNext]],
  ["/exchanges", [Q.exchangesChanged, Q.exchangesHeld, Q.largest]],
  ["/cross-chain", [Q.chains, Q.priceYear, Q.exchangesHeld]],
  ["/halving", [Q.halvingPrices, Q.difficulty, Q.poolsByReward]],
  ["/shielded", [Q.poolsOverTime, Q.shieldingByDay, Q.ironwood, Q.shieldedNow]],
  ["/mempool", [Q.typicalFee, Q.medianFee, Q.largest]],
  ["/analytics", [Q.txKinds, Q.medianFee, Q.largest]],
  ["/learn", [Q.shieldedNow, Q.poolsOverTime]],
];

/** What an answer that cites no page was read with. */
const AFTER_TOOL: Readonly<Record<string, readonly string[]>> = {
  zec_price_history: [Q.priceYear, Q.halvingNext],
  zcash_reference: [Q.shieldedNow, Q.poolsOverTime, Q.halvingNext],
};

/** Case, spacing and the closing mark are the reader's, not a different question. */
const plain = (question: string): string =>
  question
    .toLowerCase()
    .replace(/[\s?.!]+/g, " ")
    .trim();

/** Empty for an answer that did not arrive whole, or about nothing these questions are near. */
export function nextQuestions(exchange: Exchange, asked: readonly string[]): string[] {
  if (exchange.status !== "complete" || exchange.unanswered || exchange.stopped) return [];
  if (exchange.answer.trim() === "") return [];
  const near = [
    ...exchange.tables.flatMap(afterTable),
    ...exchange.charts.flatMap(afterChart),
    ...exchange.sources.flatMap(
      ({ href }) => AFTER_PAGE.find(([path]) => href.startsWith(path))?.[1] ?? [],
    ),
    ...exchange.steps.flatMap(({ tool }) => (tool === undefined ? [] : (AFTER_TOOL[tool] ?? []))),
  ];
  const before = new Set(asked.map(plain));
  return [...new Set(near)].filter((q) => !before.has(plain(q))).slice(0, MAX_NEXT_QUESTIONS);
}
