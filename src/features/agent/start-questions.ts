import { SHIELD } from "@/components/PrivacyShield";

/**
 * What the console offers before the first question: six cards, each a real question that clicking
 * sends, and a row of topics that put a question in the box.
 *
 * A card shows the kind of answer it opens, so only a question Zeno answers in that form may be one.
 */

export const START_CARD_IDS = [
  "exchanges",
  "pool-balances",
  "shielded-now",
  "largest",
  "mining-pools",
  "halving-prices",
] as const;
export type StartCardId = (typeof START_CARD_IDS)[number];

export interface StartCard {
  id: StartCardId;
  question: string;
  /** What the answer is made of, shown above the question. */
  kind: "table" | "chart" | "figure";
  /** A 24-unit outline icon, drawn where the preview's figures could not be read. */
  icon: string;
}

/** The window two of the cards ask about, and their previews read. */
export const START_WINDOW_DAYS = 30;

export const START_CARDS: readonly StartCard[] = [
  {
    id: "exchanges",
    question: "which exchanges hold the most ZEC?",
    kind: "table",
    icon: "M4 20V9l8-5 8 5v11M4 20h16M9 20v-6h6v6",
  },
  {
    id: "pool-balances",
    question: "how have the shielded pools changed over time?",
    kind: "chart",
    icon: "M3 20h18M4 16l5-6 4 3 7-8",
  },
  {
    id: "shielded-now",
    question: "how much ZEC is shielded right now?",
    kind: "figure",
    icon: SHIELD,
  },
  {
    id: "largest",
    question: `what were the largest transactions of the last ${START_WINDOW_DAYS} days?`,
    kind: "table",
    icon: "M5 8h13l-3-3M19 16H6l3 3",
  },
  {
    id: "mining-pools",
    question: `which mining pools found the most blocks in the last ${START_WINDOW_DAYS} days?`,
    kind: "table",
    icon: "M12 3 20 7.5v9L12 21 4 16.5v-9zM4 7.5 12 12l8-4.5M12 12v9",
  },
  {
    id: "halving-prices",
    question: "what was ZEC worth on each halving day?",
    kind: "figure",
    icon: "M12 3v18M8 7h6a2.5 2.5 0 0 1 0 5H9.5a2.5 2.5 0 0 0 0 5H16",
  },
];

export interface StartTopic {
  label: string;
  question: string;
}

/** The label is not the question, so a topic fills the box for the reader to see and send. */
export const START_TOPICS: readonly StartTopic[] = [
  { label: "Ironwood", question: "what is Ironwood?" },
  { label: "a block", question: "what happened in block 3428150?" },
  {
    label: "cross-chain swaps",
    question: "which chains move the most ZEC in and out of Zcash?",
  },
  { label: "fees", question: "what does a typical transaction cost, and why?" },
  { label: "the next halving", question: "when is the next halving, and what changes?" },
  { label: "the public API", question: "what are the public API's rate limits?" },
];
