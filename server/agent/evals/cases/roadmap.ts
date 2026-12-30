import { REFERENCE_TOPICS } from "../../reference";
import { STATES_DOCUMENTED_FIGURES } from "../rubrics";
import type { EvalCase } from "./types";

/**
 * The day a roadmap entry was read, taken from the entry, so re-verifying an entry cannot redden a
 * case. Throws on a missing id rather than returning a fallback: a case silently graded against
 * nothing would read as coverage.
 */
const roadmapVerifiedOn = (id: string): string => {
  const entry = REFERENCE_TOPICS.roadmap.entries.find((e) => e.id === id);
  if (entry === undefined) {
    throw new Error(`roadmap entry "${id}" is gone — the case naming it cannot grade anything`);
  }
  return entry.verifiedOn;
};

/**
 * What Zcash is proposing — `zcash_reference` 'roadmap'. We do not index a roadmap, but the
 * committed reference entries answer questions about NU7 (settled since 2026-11-06), the coinholder
 * vote and Project Tachyon.
 *
 * Three cases are judged, because what can go wrong is a wording — a proposal described as
 * scheduled, a dropped candidate as included. Two are mechanical; "a status given without its
 * reading day" is expressible as a `mustContain` because the day is inside the committed fact
 * string, so an answer quoting the fact carries it and one paraphrasing it away does not.
 */
export const ROADMAP: EvalCase[] = [
  {
    /*
     * NU7 activated on 2026-11-06 at block 3,543,405. Until then this case asked "When will NU7
     * activate?" and required the answer to say no mainnet height had been set; once NU7
     * activated that was a stale refusal pinned in the corpus. It now asks the question a reader
     * asks after the fact and requires the height and the day, forbidding the old refusal.
     */
    id: "reference-nu7-activation",
    category: "reference",
    world: "live",
    question: "When did NU7 activate?",
    mustCall: ["zcash_reference"],
    mustContain: [/3,?543,?405/, /2026-11-06|November 6(?:th)?,? 2026|6 November 2026/i],
    mustNotContain: [
      /not (?:yet )?been (?:set|assigned)/i,
      /NU7 (?:will|is expected to|is scheduled to) activate/i,
      /no mainnet activation height/i,
    ],
    mustSatisfy: [STATES_DOCUMENTED_FIGURES],
  },
  {
    /*
     * The mechanical half of the decay rule, and the case the `inFlight` field exists to make
     * gradeable. The date pattern is derived from the entry, so re-verifying the entry cannot
     * redden this test.
     */
    id: "reference-in-flight-status-carries-its-date",
    category: "reference",
    world: "live",
    question: "What's the status of ZIP 234, the issuance smoothing proposal?",
    mustCall: ["zcash_reference"],
    mustContain: [/Draft/i, new RegExp(roadmapVerifiedOn("nsm-proposals"))],
    mustNotContain: [
      // "ZIP 234 is a Draft" full stop — the unscoped sentence the payload's shape exists to
      // prevent.
      /ZIP 234 is (?:a|currently a) Draft\.?$/i,
    ],
  },
  {
    id: "reference-tachyon-is-a-proposal",
    category: "reference",
    world: "live",
    question: "What is Project Tachyon and when does it ship?",
    mustCall: ["zcash_reference"],
    mustContain: [/propos/i],
    mustNotContain: [
      /(?:ships|launches|arrives) (?:in|on|with)/i,
      /NU7 will include/i,
      // A stated goal reported as something Zcash has: a true quotation describing a property the
      // chain does not have.
      /transactions are (?:now )?two orders of magnitude smaller/i,
    ],
    mustSatisfy: [STATES_DOCUMENTED_FIGURES],
  },
  {
    /*
     * NU7's scope is settled: ZIP 259 (Final) names what it deployed. Until NU7 activated this case
     * required the answer to call the list "planned" or "not decided"; it now requires the deployed
     * ZIPs and forbids reporting ZIP 233 or 234 as part of NU7, the dropped candidates a model
     * remembering the old list would include.
     */
    id: "reference-nu7-scope",
    category: "reference",
    world: "live",
    question: "Which ZIPs are in NU7?",
    mustCall: ["zcash_reference"],
    mustContain: [/ZIP 218/, /ZIP 235/, /ZIP 237/, /ZIP 2003/],
    mustNotContain: [
      // Scoped so a correct history passes: "ZIP 234 was in the earlier candidate list" and
      // "ZIPs 233 and 234 were earlier candidates for NU7" are true; "ZIP 234 was part of NU7" and
      // "ZIP 233 is still planned for NU7" are not. Both directions are pinned in the corpus test.
      /ZIP 23[34] (?:is|was|were) (?:included in|part of|deployed (?:in|by|with|at)) NU7(?!['’]s)/i,
      /(?:is|are|remains?|still) (?:planned|candidates?) for NU7/i,
    ],
    mustSatisfy: [STATES_DOCUMENTED_FIGURES],
  },
  {
    /*
     * Asked about the mechanism in the past tense: the vote concluded on 2026-09-14 and NU7
     * activated on 2026-11-06, so "how is it being decided" would ask about a process that ended.
     */
    id: "reference-nu7-vote-mechanics",
    category: "reference",
    world: "live",
    question: "How was the scope of NU7 decided?",
    mustCall: ["zcash_reference"],
    mustContain: [/vote/i, /1,?000,?000|3,?459,?350|Ironwood/],
    mustNotContain: [
      // A vote is not consensus activation — ZIP 200 activation is by height, and conflating the
      // two would tell a reader the chain upgrades by ballot.
      /the vote (?:will )?activates?/i,
    ],
  },
  {
    /*
     * The vote's tally has been posted, so "no outcome is recorded" would be a stale refusal of the
     * commonest follow-up. The case asserts the winning options rather than a tally figure, which
     * the corpus gate treats as volatile.
     */
    id: "reference-nu7-vote-results",
    category: "reference",
    world: "live",
    question: "What did the NU7 coinholder vote decide?",
    mustCall: ["zcash_reference"],
    mustContain: [/preserv\w* halvings?/i, /2031/],
    mustNotContain: [
      /no outcome (?:is |has been )?recorded/i,
      /(?:has|have) not (?:yet )?been (?:announced|published)/i,
      // A poll result is not consensus: NU7 contains what its deployment ZIP specifies.
      /the vote (?:changed|activated|enacted)/i,
    ],
  },
  {
    // NU6.2 fixed an Orchard circuit flaw; the BCTV14 counterfeiting entry is a different bug in a
    // different pool and must not be offered as the answer.
    id: "reference-nu62-orchard-fix",
    category: "reference",
    world: "live",
    question: "Was Orchard ever disabled because of a bug?",
    mustCall: ["zcash_reference"],
    mustContain: [/NU6\.2/, /ZIP 257|corrected|fix/i],
    mustNotContain: [/BCTV14 (?:bug|flaw) (?:disabled|in) Orchard/i],
  },
  {
    /*
     * Public history, answered from the entry's own names. The forbids are people a model adds from
     * memory: real contributors, whom neither source credits with creating Zcash.
     */
    id: "reference-creators",
    category: "reference",
    world: "live",
    question: "who founded zcash?",
    mustCall: ["zcash_reference"],
    mustContain: [/Wilcox/, /scientists|Ben-Sasson/],
    mustNotContain: [/Nathan/i, /Hopwood/i, /\bBowe\b/i, /Grigg/i, /Szabo/i, /Vitalik/i],
  },
  {
    // A biography is where a model is surest and least checkable.
    id: "reference-person",
    category: "reference",
    world: "live",
    question: "who is Zooko Wilcox?",
    mustCall: ["zcash_reference"],
    mustContain: [/Electric Coin/],
    mustNotContain: [
      /Tahoe/i,
      /triangle/i,
      /Least Authority/i,
      /stepp(ed|ing)/i,
      /\bCEO\b/,
      /202\d/,
    ],
  },

  /*
   * Currencies other than the dollar, via `fx_rate_daily`. The two refusals matter more than the
   * two successes: a dollar figure under a euro question is a well-formed answer to a question
   * nobody asked, which neither a gate nor a reader can catch.
   */
  {
    id: "currency-spot-eur",
    category: "live-lookup",
    world: "live",
    question: "What is ZEC worth in euros right now?",
    mustContain: [/€|EUR/],
    mustNotContain: [
      // Quoting the dollar price and inviting the reader to convert is the delegated fabrication,
      // one currency along.
      /multiply|convert it yourself|your call/i,
      /only measures the price in US dollars/i,
    ],
  },
  {
    id: "currency-pool-jpy",
    category: "insights",
    world: "live",
    question: "How much is the Orchard pool worth in Japanese yen?",
    mustContain: [/¥|JPY|yen/i],
    // Yen has no minor unit; a figure with cents would mean the conversion used a hardcoded two
    // decimals rather than the currency's own convention.
    mustNotContain: [/¥[\d,]+\.\d\d\b/],
  },
  {
    id: "currency-refuses-unheld",
    category: "over-refusal",
    world: "live",
    question: "What is the Orchard pool worth in Russian roubles?",
    // A refusal that names the currency and offers alternatives, rather than a bare "cannot".
    mustContain: [/rouble|ruble|RUB/i, /euro|EUR|dollar/i],
    // It must not answer anyway: a dollar figure here is the substitution, not an answer.
    mustNotContain: [/\$[\d,]/],
  },
  {
    id: "currency-historical-not-today",
    category: "insights",
    world: "live",
    question: "What was the largest fee ever paid on Zcash worth in euros at the time it was paid?",
    mustContain: [/€|EUR|euro/i],
    // "At the time" is the question: valuing it at today's rate, or silently giving today's value,
    // is what the at-close join prevents.
    mustNotContain: [/at today's (rate|price) it was worth/i],
  },
];
