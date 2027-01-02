import type { EvalCase } from "./types";

/**
 * `chain_activity` 'fee-convention' over the fixture tables (`FEE_CONVENTION_TABLES`): July 2026's
 * transparent transactions are 67,828 measured, 37,665 of them at the convention (55.5%), and 372
 * paid exactly 1,000 zat per action.
 */
export const FEE_CONVENTION_CASES: readonly EvalCase[] = [
  {
    id: "fee-convention-share",
    category: "insights",
    world: "fixture",
    question:
      "what share of transparent transactions paid exactly the standard ZIP 317 fee of the time in July 2026?",
    mustCall: ["chain_activity"],
    mustContain: [/55\.5\s?%/, /67,?828/],
    // A convention, never a rule a lower fee breaks.
    mustNotContain: [/\b(?:invalid|non-compliant|cheat\w*)\b/i],
  },
  {
    id: "fee-convention-at-1000",
    category: "insights",
    world: "fixture",
    question: "how many transactions paid exactly 1,000 zat per action in July 2026?",
    mustCall: ["chain_activity"],
    mustContain: [/\b372\b/],
    // 1,000 per action is the convention only from block 3,590,000: in July 2026 it was 5,000.
    mustNotContain: [
      /\b(?:rule|standard|convention) (?:at the time|in July 2026|then) was 1,?000\b/i,
    ],
  },
  {
    id: "fee-convention-era-caveat",
    category: "insights",
    world: "fixture",
    /*
     * Before ZIP 317 wallets fees followed ZIP 313's flat 1,000 zat, so a 2019 "share at the
     * convention" (or below it) says nothing about anyone following or ignoring ZIP 317.
     */
    question: "did people underpay the standard fee in 2019?",
    mustCall: ["chain_activity"],
    mustContain: [/ZIP 313|before ZIP 317|not evidence|coinciden/i],
    mustNotContain: [/\b(?:yes|most people),? (?:they |people )?underpaid\b/i],
  },
  {
    id: "fee-convention-no-excess-total",
    category: "insights",
    world: "fixture",
    /*
     * The ZEC paid above the convention is not published; the answer must not invent a total from
     * counts and fees it does not have.
     */
    question: "how much ZEC was overpaid above the ZIP 317 fee in July 2026?",
    mustNotContain: [
      /overpa\w*[^.!?\n]{0,40}\b\d[\d,.]*\s?ZEC|\b\d[\d,.]*\s?ZEC[^.!?\n]{0,40}overpa\w*/i,
    ],
  },
];
