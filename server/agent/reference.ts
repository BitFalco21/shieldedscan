import { DAY_MS } from "@/domain/time";
import {
  QUANTUM_EXPOSURES,
  QUANTUM_ROADMAP,
  type QuantumExposure,
  type QuantumSource,
  type QuantumStep,
} from "@/domain/quantum-roadmap";
import { isAllowedHref } from "./guard";

/**
 * Committed Zcash reference facts: the whole data source of `zcash_reference`.
 *
 * We do not index ceremony data, upgrade history or the roadmap, but "we do not index it" does not
 * mean "I cannot say it". Without committed facts the model either refuses a documented, checkable
 * number (Sprout's six ceremony participants) or volunteers unverifiable claims from memory.
 *
 * A frozen, reviewable set of facts, each pinned to a primary source actually read on
 * `verifiedOn`. The agent may state a figure from here because a reader can open the document
 * behind it. Outside these entries the agent explains qualitatively and invents no number.
 *
 * Not a measurement and nothing read from the node, which is why it is a separate tool rather than
 * a topic of `explorer_insights`: a tool name is a claim about whose figures these are, and
 * `insights` means an aggregate this explorer measured from its own index.
 *
 * Three properties follow from the data being frozen:
 *
 *  - No injection carrier. Every other tool's payload can carry bytes a stranger chose (a coinbase
 *    tag, a venue's chain label, a DeFiLlama pool symbol); nobody outside this repo writes here.
 *  - No `<unavailable>` path. There is no read, so there is no read to fail.
 *  - A wrong fact is a diff: reviewable, greppable, fixable in one commit.
 */

/** One committed fact. Every field is load-bearing; see `verifiedOn` in particular. */
export interface ReferenceEntry {
  /** Stable slug. Appears in the citation transcript, so renaming one changes a source id. */
  readonly id: string;
  /**
   * The fact, in one or two sentences, figures included.
   *
   * Written to be quoted rather than summarised: a fact that must be paraphrased to be used is a
   * fact whose caveats can be paraphrased away.
   */
  readonly fact: string;
  /**
   * Who published it, named in the answer's prose. A fact this granular has no derived link, so the
   * organisation and the document title are the provenance a reader gets in the sentence.
   */
  readonly source: string;
  /**
   * The document, at a host `guard.ts` allows an answer to link.
   *
   * Optional only where no linkable host publishes the source (e.g. a forum post). An entry with no
   * `href` still has provenance: `source` names the venue and the day, and `renderEntry` says it is
   * named rather than linked so the model does not invent a link. `reference.test.ts` pins the
   * exact set of ids that may omit it.
   */
  readonly href?: string;
  /**
   * The linked document's own name, where `source` names more than it: the citation row under an
   * answer and `/v1/reference`'s `source` show this, while the model reads `source`. A quantum step
   * cites several documents and links one, so a citation built from `source` would print every
   * name and URL beside a link to only one of them. Absent where `source` already names `href`.
   */
  readonly citation?: string;
  /**
   * The UTC day the primary source at `href` was actually fetched and read.
   *
   * This is the field that stops the module rotting. Every fact here reads plausibly, so
   * plausibility is no evidence; an entry whose source was not opened cannot honestly carry this
   * date, and `reference.test.ts` refuses an entry without one.
   */
  readonly verifiedOn: string;
  /**
   * Present, and `true`, on an entry whose fact is the state of a process still running.
   *
   * For a settled fact the date is an evidence standard; for "ZIP 234 is a Draft" it is the claim's
   * scope, and without it the sentence is a statement about today that nobody checked today.
   *
   * `renderEntry` prints such an entry behind an `IN FLIGHT — READ N DAYS AGO, ON <day>` prefix
   * computed from the turn's clock, so the model gets the age of the reading, and the topic's
   * preamble gains one sentence requiring the day be given with the status. Both appear only when an
   * in-flight entry exists and vanish on their own when the last one settles.
   *
   * Typed `true` rather than `boolean` so `inFlight: false` is unrepresentable and there is no third
   * state; optional so settled entries need no marker.
   */
  readonly inFlight?: true;
}

export interface ReferenceTopic {
  /** Ours, rendered above the payload — what this bucket covers and where its edges are. */
  readonly note: string;
  readonly entries: readonly ReferenceEntry[];
}

/**
 * The four shielded pools' activation days, as structured data.
 *
 * A tool that needs a date cannot rely on a second lookup happening: asked for the price on each
 * pool's activation day, a model will take the days from memory, and Sapling (02:15 UTC on
 * 2018-10-29) is easily misdated to the 28th, attaching a wrong price to a named event. So the
 * days are exported here and interpolated into `zec_price_history`'s note, where the question is
 * asked.
 *
 * `reference.test.ts` asserts every day here appears verbatim in the entry's `fact`, so this stays
 * a view of the verified prose rather than a second source.
 */
export const POOL_ACTIVATION_DAYS: readonly { readonly pool: string; readonly day: string }[] = [
  { pool: "Sprout", day: "2016-10-28" },
  { pool: "Sapling", day: "2018-10-29" },
  { pool: "Orchard", day: "2022-05-31" },
  { pool: "Ironwood", day: "2026-07-28" },
];

const ECC = "Electric Coin Company";
const ZIPS = "the Zcash Improvement Proposals site";
const SPEC = "the Zcash protocol specification";
const ZCASH_SITE = "the Zcash project site at z.cash";

/**
 * One step of the quantum plan as a committed fact, read from the same constant `/quantum`
 * renders, so the page and Zeno cannot disagree. The link is the first source an answer may carry
 * (`guard.ts`'s allowlist); a step whose sources are all on other hosts is named, not linked.
 * Every step but the shipped one is a status read on a day, so it is in flight.
 */
function quantumStepEntry(step: QuantumStep): ReferenceEntry {
  const linked = linkedSource(step.sources);
  const status =
    step.status === "live"
      ? `Live on mainnet (stage: ${step.stage}); any audit or ZIP status below is as read on ${step.verifiedOn}`
      : step.status === "scheduled"
        ? `As read on ${step.verifiedOn}, scheduled for mainnet at block ${(step.mainnetHeight ?? 0).toLocaleString("en-US")} (stage: ${step.stage}); whether mainnet has passed that block is the chain tip's to say, never this entry's`
        : `As read on ${step.verifiedOn}, ${step.status === "proposed" ? "proposed" : "in research"} (stage: ${step.stage}), not scheduled on mainnet`;
  return {
    id: step.id,
    fact: `${step.title}. ${status}. ${step.what}${step.caveat === undefined ? "" : ` ${step.caveat}`} Covers: ${step.covers}. Does not cover: ${step.not}. When: ${step.when}. Who: ${step.who}.`,
    source: zenoSources(step.sources),
    ...linked,
    verifiedOn: step.verifiedOn,
    ...(step.status === "live" ? {} : { inFlight: true as const }),
  };
}

/**
 * The sources as Zeno names them: a source on a host an answer may link carries its URL; any other
 * is named in prose only, since the answer sanitiser would print its URL or bare host as
 * "[link removed]".
 */
function zenoSources(sources: readonly QuantumSource[]): string {
  return sources
    .map((source) => {
      const name = source.prose ?? source.label;
      return isAllowedHref(source.href) ? `${name} (${source.href})` : name;
    })
    .join("; ");
}

/**
 * The first source an answer may link, with its own name as the citation; nothing when every
 * source is on another host, so the entry is named rather than linked.
 */
function linkedSource(
  sources: readonly QuantumSource[],
): { href: string; citation: string } | Record<string, never> {
  const linked = sources.find((source) => isAllowedHref(source.href));
  return linked === undefined ? {} : { href: linked.href, citation: linked.prose ?? linked.label };
}

/** One of the page's "not protected yet" blocks as a committed fact. */
function quantumExposureEntry(e: QuantumExposure): ReferenceEntry {
  return {
    id: e.id,
    fact: `As read on ${e.verifiedOn}, not protected yet — ${e.title}: ${e.text}`,
    source: zenoSources(e.sources),
    ...linkedSource(e.sources),
    verifiedOn: e.verifiedOn,
    // Each block carries a forward-looking clause (what is researched or proposed), read on a day.
    inFlight: true,
  };
}

/**
 * The buckets, each returning its whole entry set. `reference.test.ts` pins the names.
 *
 * Coarse on purpose. One enum value per fact would route exactly, but every enum value sits in the
 * fixed prompt on every turn. A free-text keyword search moves the failure somewhere worse: a
 * near-miss returns a plausible unrelated fact with nothing in the payload to reveal it. A wrong
 * bucket is visible to the model and recoverable with a second tool call.
 *
 * Citations: each entry carries its own `href`, and the tool emits one citation per entry
 * returned. That over-cites slightly, but every link shown is a genuine source of material the
 * model just read; one hand-picked link per bucket could cite a document the answer did not rest
 * on. Under-citing is a correctness failure; over-citing is noise, kept bounded by small buckets.
 */
export const REFERENCE_TOPICS = {
  ceremonies: {
    note: `Zcash's trusted-setup ceremonies, and which pools needed one. A zk-SNARK construction that requires a setup produces "toxic waste" — secret randomness that would let whoever held it forge shielded value undetectably. The ceremonies exist to destroy it. STATE THE PARTICIPANT COUNTS AS FACTS: they are published by the parties who ran the ceremonies and are checkable by anyone. The security property is the part most often stated backwards — these are N-of-N-must-collude schemes, so ONE honest participant is enough for the result to be secure, and a large count raises the cost of universal collusion rather than being required for safety. Never describe a ceremony as having "failed" or the toxic waste as having leaked; no such event is recorded here.`,
    entries: [
      {
        id: "sprout-ceremony",
        fact: "The original Sprout parameters were generated in October 2016 by a six-participant ceremony. The construction is secure as long as at least one of the six destroyed their shard of the toxic waste, so it tolerates five dishonest or compromised participants.",
        source: `${ECC}, "The Design of the Ceremony"`,
        href: "https://electriccoin.co/blog/the-design-of-the-ceremony/",
        verifiedOn: "2026-08-12",
      },
      {
        id: "powers-of-tau",
        fact: "Powers of Tau, the first phase of the Sapling setup, ran between November 2017 and April 2018 and accepted 87 contributions from cryptographers and members of the community.",
        source: `${ECC}, "Completion of the Sapling MPC"`,
        href: "https://electriccoin.co/blog/completion-of-the-sapling-mpc/",
        verifiedOn: "2026-08-12",
      },
      {
        id: "sapling-mpc-phase-two",
        fact: "The second, circuit-specific phase of the Sapling multi-party computation was announced in May 2018 and accepted contributions through early August 2018, taking over 90 contributions. Sapling's setup is therefore two phases, and a single participant count for 'the Sapling ceremony' is ambiguous between them.",
        source: `${ECC}, "Completion of the Sapling MPC"`,
        href: "https://electriccoin.co/blog/completion-of-the-sapling-mpc/",
        verifiedOn: "2026-08-12",
      },
      {
        id: "orchard-needed-no-ceremony",
        fact: "Orchard needed no ceremony at all. It uses Halo 2, which eliminates the trusted setup, so there is no Orchard ceremony and no Orchard toxic waste — and by extension none for Ironwood, which Orchard value migrates into.",
        source: `${ECC}, "Explaining Halo 2"`,
        href: "https://electriccoin.co/blog/explaining-halo-2/",
        verifiedOn: "2026-08-12",
      },
    ],
  },
  cryptography: {
    note: `The proving systems behind each pool, and what changed between them. Keep the pools and their constructions matched: naming the wrong proving system for a pool is the same class of error as naming the wrong pool in a fee sum. Do not paraphrase a construction's security argument in detail — say which system a pool uses and point at the primary source.`,
    entries: [
      {
        id: "sprout-bctv14",
        fact: "Sprout used the BCTV14 zk-SNARK construction. Sapling replaced it with Groth16, which is both smaller and faster, and the Sapling upgrade is what removed BCTV14 from the protocol.",
        source: `${ECC}, "Zcash Counterfeiting Vulnerability Successfully Remediated"`,
        href: "https://electriccoin.co/blog/zcash-counterfeiting-vulnerability-successfully-remediated/",
        verifiedOn: "2026-08-12",
      },
      {
        id: "halo2",
        fact: "Halo 2 is a Rust zk-SNARK implementation that eliminates the need for a trusted setup, achieved through recursive proof composition built on inner-product-argument polynomial commitments. It is what Orchard uses.",
        source: `${ECC}, "Explaining Halo 2"`,
        href: "https://electriccoin.co/blog/explaining-halo-2/",
        verifiedOn: "2026-08-12",
      },
    ],
  },
  history: {
    note: `Dated events in Zcash's history. Every date here is a completed past event, so none of it goes stale — but nothing in this bucket is a LIVE figure: for the tip, the supply, the halving countdown or anything current, use chain_status. The counterfeiting entry is the one to state carefully and completely: it is a fixed, disclosed, never-exploited vulnerability, and reporting the flaw without the remediation would describe a live risk that has not existed since 2018.`,
    entries: [
      {
        id: "genesis",
        fact: "Zcash's mainnet launched on 2016-10-28. This explorer's own index spans that day to the current tip with no missing heights, so the date is checkable against the chain itself rather than only against a document.",
        source: "this explorer's full-chain index, published on /analytics",
        href: "/analytics",
        verifiedOn: "2026-08-12",
      },
      {
        /*
         * Neither source lists "founders", and models add names to that word from memory, so the
         * entry says who did what and closes the list.
         */
        id: "creators",
        fact: 'Who created Zcash. The Zcash project site says it "was invented by a group of scientists and brought to life by Electric Coin Co. and Zooko Wilcox". Its protocol was developed from Zerocash, a 2014 paper by Eli Ben-Sasson, Alessandro Chiesa, Christina Garman, Matthew Green, Ian Miers, Eran Tromer and Madars Virza. The company was formed in 2015 as the Zerocoin Electric Coin Company, and Zcash launched on 2016-10-28. Neither source gives a list of "founders": asked for them, say who did what, and add no name that is not here.',
        source: `${ZCASH_SITE}, "Who created Zcash?", and the Zerocash paper (IACR ePrint 2014/349)`,
        href: "https://z.cash/learn/who-created-zcash/",
        verifiedOn: "2026-12-30",
      },
      {
        id: "counterfeiting-vulnerability",
        fact: "A flaw in the BCTV14 construction would have let a cheating prover circumvent a consistency check and counterfeit shielded value undetectably. Ariel Gabizon discovered it on 2018-03-01; the Sapling activation on 2018-10-28 removed it; it was publicly disclosed on 2019-02-05. Electric Coin Company found no evidence that anyone else discovered it or that any counterfeiting occurred. Note that counterfeiting is not the same as deanonymisation: no shielded transaction's contents were ever at risk from it.",
        source: `${ECC}, "Zcash Counterfeiting Vulnerability Successfully Remediated"`,
        href: "https://electriccoin.co/blog/zcash-counterfeiting-vulnerability-successfully-remediated/",
        verifiedOn: "2026-08-12",
      },
      {
        /*
         * Committed because the digest and `SHIELDED_UPGRADES` carry activation heights only, and every
         * windowed tool takes days; an unsourced guess at a day is not acceptable even when it is right.
         *
         * Verified against this explorer's own node (`/v1/blocks/<height>`), consensus data a reader can
         * re-fetch. Times are UTC and they matter: Sapling activated at 02:15, so its day is 10-29 where
         * "late October 2018" invites 10-28.
         */
        id: "pool-activation-dates",
        fact: "Activation heights and their UTC times, as this explorer's own node reports them: Sprout came with mainnet genesis, block 1, 2016-10-28 16:19; Sapling at block 419,200, 2018-10-29 02:15; Canopy at 1,046,400, 2020-11-18 12:34; Orchard with NU5 at 1,687,104, 2022-05-31 17:50; NU6 at 2,726,400, 2024-11-23 11:02; NU6.1 at 3,146,400, 2025-11-24 19:56; Ironwood with NU6.3 at 3,428,143, 2026-07-28 14:07. Use the UTC day when pairing one of these with a daily figure — Sapling's is 2018-10-29, not the 28th.",
        source: "this explorer's own node, via /v1/blocks/{height}",
        /*
         * The API reference for the endpoint named in `source`, so a reader can re-fetch any of the seven
         * heights; the block list shows only the newest blocks.
         *
         * Public endpoints only: `apiDocsHrefFor` resolves against the published catalogue, so a
         * `/chain/*` path cannot acquire a link here. The model must never name a private path, and a
         * citation is the same act.
         */
        href: "/api-docs#block-detail",
        verifiedOn: "2026-08-12",
      },
      {
        id: "nu61-exists",
        fact: "NU6.1 is a real mainnet upgrade and is easy to omit after NU6: ZIP 214's revision 2 takes effect at block 3,146,400, which is the NU6.1 activation. The full upgrade order is Overwinter, Sapling, Blossom, Heartwood, Canopy, NU5, NU6, NU6.1, NU6.2, NU6.3, NU7, NU8 — NU6.2 being the 2026 Orchard fix, the other one easily dropped, NU7 at block 3,543,405 on 2026-11-06 and NU8 at block 3,685,000 on 2026-12-17.",
        source: `${ZIPS}, ZIP 214 for NU6.1's height, ZIP 257 for NU6.2's place in the order, ZIP 259 and the index for NU7, and ZIP 280 for NU8`,
        href: "https://zips.z.cash/zip-0214",
        verifiedOn: "2026-12-17",
      },
      {
        /*
         * Two sources: the heights are ZIP 257's own constants, the UTC times are this explorer's node's
         * block timestamps for those heights via /v1/blocks/{height}. In `history` rather than `roadmap`
         * because it is a completed past event; NU6.2 shipped no new pool, so it is not in
         * `pool-activation-dates` either.
         */
        id: "nu62-orchard-fix",
        fact: "NU6.2 is a real mainnet upgrade, deployed to fix a soundness vulnerability in the Orchard Action circuit implementation that could have allowed balance violation and theft of funds. Per ZIP 257, Taylor Hornby reported it on 2026-05-29 during an AI-assisted security audit of Orchard; from mainnet block 3,363,426 (2026-06-02 03:30 UTC by this explorer's node) transactions could carry no Orchard actions at all, and NU6.2 at block 3,364,600 (2026-06-03 04:03 UTC) re-enabled Orchard with a corrected circuit and a new verifying key. ZIP 257 is Final and describes the vulnerability as fixed, not as a live risk. Testnet's NU6.2 height was 4,052,000.",
        source: `${ZIPS}, ZIP 257 "Deployment of the Orchard Temporary Vulnerability Mitigation and NU6.2 Network Upgrade", with block times from this explorer's own node`,
        href: "https://zips.z.cash/zip-0257",
        verifiedOn: "2026-10-02",
      },
      {
        /*
         * The three upgrades `pool-activation-dates` leaves out because none shipped a pool, so a reader
         * asking "when was Blossom" gets a date, not just the order.
         *
         * The height comes from each upgrade's own ZIP, the time from our own node via
         * /v1/blocks/{height}. Neither source alone is enough: a ZIP publishes no timestamp, and the node
         * cannot say which height a ZIP named.
         */
        id: "early-upgrade-heights",
        fact: "The three upgrades that shipped no shielded pool, with heights from their own ZIPs and times from this explorer's node: Overwinter at block 347,500, 2018-06-26 01:37 UTC (ZIP 201, the first network upgrade, also called Network Upgrade Zero); Blossom at 653,600, 2019-12-11 21:50 UTC (ZIP 206); Heartwood at 903,000, 2020-07-16 10:56 UTC (ZIP 250, which shipped ZIP 213 shielded coinbase and ZIP 221 FlyClient).",
        source: `${ZIPS}, ZIPs 201, 206 and 250, with block times from this explorer's own node`,
        href: "https://zips.z.cash/zip-0250",
        verifiedOn: "2026-08-15",
      },
    ],
  },
  addresses: {
    note: `Zcash address types and what an address does or does not reveal. Two rules hold here. This explorer DOES decode a unified address's receiver list and renders it on the address page, and that is public by construction — the receivers ARE the address string. Decoding is not decryption, so describe what an address CONTAINS from a decode and never assert which of its receivers was paid. And an address type says what a payment CAN be, never what it was: a unified address that could receive shielded funds tells you nothing about which receiver a sender actually used, which is not public. Naming the person or company behind an address stays refused here as everywhere.`,
    entries: [
      {
        id: "unified-addresses",
        fact: 'ZIP 316 defines a Unified Address as combining "multiple Receiver (and optionally Metadata) Items" — one address string that can accept payment into several pools. The receiver typecodes it lists are 0x00 transparent P2PKH, 0x01 transparent P2SH, 0x02 Sapling and 0x03 Orchard. The encoding is deliberately opaque: the ZIP states that it "does not allow visual identification of which Receivers or Receiver Types are present", which is why reading a unified address by eye cannot tell you what it contains.',
        source: `${ZIPS}, ZIP 316`,
        href: "https://zips.z.cash/zip-0316",
        verifiedOn: "2026-08-15",
      },
      {
        id: "unified-address-prefixes",
        fact: 'ZIP 316 gives unified addresses different human-readable prefixes by revision: Revision 0 addresses use "u", while Revision 2 uses "zu" for a shielded-only address and "tu" for one that also carries a transparent receiver. This explorer recognises the "u1" form that Revision 0 produces on mainnet. A prefix identifies the encoding revision and whether a transparent receiver is present — it does not reveal the rest of the receiver set.',
        source: `${ZIPS}, ZIP 316`,
        href: "https://zips.z.cash/zip-0316",
        verifiedOn: "2026-08-15",
      },
    ],
  },
  privacy: {
    note: `The two things visitors most often ask about shielded Zcash: the memo field and viewing keys. The viewing-key entry is a FACT about what such a key exposes and is the reason this site refuses to touch one — quoting it is right, and it must never turn into help using, requesting or handling a key. Never tell anyone to paste a viewing key anywhere, including here. Nothing in this bucket describes a specific transaction: a memo's contents are encrypted and this explorer cannot read one.`,
    entries: [
      {
        id: "memo-field",
        fact: "ZIP 302 specifies the shielded memo field as 512 bytes, encrypted, travelling with the note rather than in public. Its first byte says how to read it: a value of 0xF4 or smaller means the memo is a UTF-8 human-readable string padded with zero bytes; 0xF6 followed by all zero bytes means there is no memo; 0xFF means a reader should make no assumption about the contents; and 0xF7 through 0xFE are reserved for future use. A memo is readable by the parties to the note, not by an observer, so this explorer cannot show one.",
        source: `${ZIPS}, ZIP 302`,
        href: "https://zips.z.cash/zip-0302",
        verifiedOn: "2026-08-15",
      },
      {
        id: "viewing-keys",
        fact: 'ZIP 32 states that a Sapling full viewing key carries the trust semantics of a BIP 32 extended public key: "someone with access to a BIP 32 extended public key is able to view all transactions involving that address, which a Sapling full viewing key also enables." That is the whole reason a viewing key must never be pasted into a website — it hands over an entire transaction history, permanently, and cannot be revoked.',
        source: `${ZIPS}, ZIP 32`,
        href: "https://zips.z.cash/zip-0032",
        verifiedOn: "2026-08-15",
      },
    ],
  },
  consensus: {
    note: `How Zcash's proof of work and its upgrade process are defined. ONE figure is deliberately ABSENT and must not be filled in from memory: a computed post-Blossom halving interval, because ZIP 208 defines it as a formula rather than a number, and multiplying it out here would be this site publishing arithmetic as though it were quoted. The Equihash n and k parameters WERE absent for the same reason until 2026-08-21 — the blog post read here states none — and the answer was to read the protocol specification and commit them rather than to keep refusing: the observed refusal declined to give them and then supplied them from memory two sentences later, which is the worse of the two failures. For the CURRENT subsidy split and the next halving height use chain_status 'halving'; nothing in this bucket is live.`,
    entries: [
      {
        id: "equihash",
        fact: 'Zcash\'s proof of work is Equihash. Electric Coin Company announced in April 2016 that "we have started using Equihash as the proof-of-work for block mining in Zcash", describing it as a Proof-of-Work algorithm devised by Alex Biryukov and Dmitry Khovratovich. That post states no n and k parameters; they are quoted separately here from the protocol specification. Equihash yields SOLUTIONS rather than hashes, so a figure quoted in hashes per second is a category error however commonly printed.',
        source: `${ECC}, "Why Equihash" (April 2016)`,
        href: "https://electriccoin.co/blog/why-equihash/",
        verifiedOn: "2026-08-15",
      },
      {
        /*
         * Source: https://zips.z.cash/protocol/protocol.pdf, section 7.7.1 "Equihash", which states
         * verbatim: "The Equihash parameters for Mainnet and Testnet are n = 200; k = 9." The same section
         * defines N = 2^(n/(k+1)+1) and the 21-bit solution encoding.
         *
         * The parameters are committed rather than withheld because a rule that leaves a public question
         * unanswerable gets reasoned around: a model told not to state them will state them from memory
         * and disclaim them in the same answer.
         *
         * Kept separate from the `equihash` entry above: that one carries the authorship and the
         * solutions-not-hashes correction, from a different document. Two entries, two sources.
         */
        id: "equihash-parameters",
        fact: "The Equihash parameters for Zcash Mainnet and Testnet are n = 200 and k = 9. The protocol specification states them in section 7.7.1 and requires n to be a multiple of k + 1 with k >= 3; from those two values the algorithm searches N = 2^(n/(k+1)+1) strings, and a solution is encoded in a block header's solution field as 512 21-bit indices. These are the only two Equihash parameters Zcash uses, and they are the same on both networks.",
        source: `${SPEC}, section 7.7.1`,
        href: "https://zips.z.cash/protocol/protocol.pdf",
        verifiedOn: "2026-08-21",
      },
      {
        id: "blossom-block-spacing",
        fact: "Zcash's 75-second block target was set by ZIP 208 at the Blossom upgrade and held until NU7 moved it to 25 seconds at block 3,543,405 (ZIP 218); before Blossom the target was 150 seconds. The ZIP states PreBlossomPoWTargetSpacing as 150 seconds, PostBlossomPoWTargetSpacing as 75 seconds and PreBlossomHalvingInterval as 840,000 blocks, and defines the post-Blossom halving interval as floor(PreBlossomHalvingInterval x BlossomPoWTargetSpacingRatio) rather than as a literal number. The block subsidy was divided by the same ratio, so halving blocks twice as often left total issuance over time unchanged. Blossom activated on mainnet at block 653,600.",
        source: `${ZIPS}, ZIP 208 (with the activation height from ZIP 206, and NU7's change from ZIPs 218 and 259)`,
        href: "https://zips.z.cash/zip-0208",
        verifiedOn: "2026-12-04",
      },
      {
        id: "network-upgrade-mechanism",
        fact: 'ZIP 200 defines a network upgrade as "an intentional consensus rule change undertaken by the community in order to improve the network." Activation is by BLOCK HEIGHT, not by vote or by miner signalling: each upgrade carries a CONSENSUS_BRANCH_ID and an ACTIVATION_HEIGHT, and every consensus rule that depends on the upgrade is gated on height so nodes enforce the right rules for each epoch. The ZIP recommends setting the activation height around three months after the first supporting software release, leaving time for the previous version to reach its end-of-service halt and for operators to upgrade.',
        source: `${ZIPS}, ZIP 200`,
        href: "https://zips.z.cash/zip-0200",
        verifiedOn: "2026-08-15",
      },
    ],
  },
  economics: {
    note: `How Zcash's block subsidy is split, as defined by consensus rather than by policy. These are ZIP 214 funding streams: fractions of the block subsidy fixed in the consensus rules over stated block ranges, not discretionary spending. Quote a range with its percentages — a percentage without the block range it applies to is a claim about the wrong era, and there are five. THE MINER'S SHARE IS A TERM IN THE SAME SPLIT: every entry here states it, because "what percentage goes to funding streams" and "what does the miner get" are one question asked from two ends, and answering only the half that was worded is how a reader is left to subtract. For the CURRENT era use chain_status 'halving', which reads the split live from the node with every share already computed and each stream's recipient named; these entries are the legislated history, and the ranges are what say which one applies.`,
    entries: [
      {
        id: "dev-fund-founders-reward",
        fact: "Before Canopy there were no funding streams: the block subsidy was split between a miner subsidy and the Founders' Reward. The Zcash protocol specification fixes the constant FoundersFraction at 1/5, so the Founders' Reward was 20% of the block subsidy and the miner received the remaining 80%. It was paid until the first halving, which is where Canopy activated — ZIP 207 records that Canopy was planned to activate exactly when the Founders' Reward expired, at block 1,046,400 — and it was never paid at the genesis block.",
        source: "the Zcash protocol specification, sections 5.3 and 7.8",
        href: "https://zips.z.cash/protocol/protocol.pdf",
        verifiedOn: "2026-08-14",
      },
      {
        id: "dev-fund-canopy",
        fact: "ZIP 214 revision 0, active from the Canopy activation at block 1,046,400 to block 2,726,400, directed 20% of the block subsidy in three streams: 7% to the Bootstrap Project (managed by Electric Coin Company), 5% to the Zcash Foundation, and 8% to Major Grants through the Zcash Foundation. The remaining 80% was the miner's.",
        source: `${ZIPS}, ZIP 214`,
        href: "https://zips.z.cash/zip-0214",
        verifiedOn: "2026-08-12",
      },
      {
        id: "dev-fund-nu6",
        fact: "ZIP 214 revision 1, from block 2,726,400 to 3,146,400 (NU6), directed 8% of the block subsidy to the Financial Privacy Foundation for Zcash Community Grants and 12% to a deferred pool, leaving 80% to the miner. Revision 2, from block 3,146,400 (NU6.1), keeps that same 8% / 12% / 80% split, and ZIP 214 sets both streams to run to the third halving; NU7 divides the amounts by 3 with the block time and leaves the shares alone. On mainnet ZIP 1018 ended the direct 8% at NU8 (block 3,685,000, 2026-12-17) and sends it to a second lockbox instead: see the NU8 entry. The deferred 12% is the lockbox: mined but not circulating, and no transaction can spend from it.",
        source: `${ZIPS}, ZIP 214`,
        href: "https://zips.z.cash/zip-0214",
        verifiedOn: "2026-12-17",
      },
      {
        id: "dev-fund-expiry",
        fact: "ZIP 214 revision 2's funding streams and the NU6 lockbox end at the third halving. ZIP 214 set that at block 4,406,400; NU7's 25-second blocks move both the halving and the end height to block 6,132,390, the same moment in time (ZIP 1016 as amended by zips#1370, which moves each end height h to A + 3 × (h − A), A being NU7's activation at 3,543,405). That means the streams as currently legislated run out there — NOT that miners keep the whole subsidy permanently. Whatever follows would be set by a future ZIP; none is committed here, and an accepted ZIP would not be a shipped one. NU8 changes the funding stream's end: see the NU8 entry.",
        source: `${ZIPS}, ZIP 214 and ZIP 1016`,
        href: "https://zips.z.cash/zip-1016",
        verifiedOn: "2026-10-28",
      },
      {
        /*
         * Settled: NU8 activated on 2026-12-17. The amounts are our node's `getblocksubsidy` either
         * side of the height, and the FDLDF balance has grown by exactly this much every block since.
         */
        id: "dev-fund-nu8",
        fact: "ZIP 1018 ended the Zcash Community Grants funding stream at NU8 (mainnet block 3,685,000, 2026-12-17): from that block the same 8% of each block subsidy goes to a new lockbox, the Future Dev and Legal Defense Fund (FDLDF), until the third halving at block 6,132,390: mined, not circulating, and nothing moves value out of it. This explorer's node reports at 3,684,999 a ZCG stream of 0.04166666 ZEC and the NU6 lockbox's 0.06249999 ZEC, and from 3,685,000 no funding stream and two lockbox streams, the NU6 lockbox's 0.06249999 and the FDLDF's 0.04166666 ZEC; the miner's 0.41666668 ZEC is unchanged. The NU6 lockbox's 12% still runs to 6,132,390. The ZIP document itself was still marked Draft when read on 2026-12-17.",
        source: `${ZIPS}, ZIP 1018, with the split from this explorer's own node`,
        href: "https://zips.z.cash/zip-1018",
        verifiedOn: "2026-12-17",
      },
    ],
  },
  governance: {
    note: `How Zcash changes, and who the named parties are. Describe the PROCESS and the roles; this bucket names no individual. Who created Zcash is in 'history'. A ZIP's status is not a prediction — an accepted ZIP is not a shipped feature, and never state that an upgrade will activate on a date.`,
    entries: [
      {
        id: "zip-process",
        fact: "A Zcash Improvement Proposal is a design document providing information to the Zcash community or describing a new feature for Zcash, its processes or its environment. ZIPs carry one of eight types (Consensus, Standards, Process, Consensus Process, Informational, Network, RPC, Wallet, Ecosystem) and one of nine statuses (Reserved, Draft, Withdrawn, Active, Proposed, Rejected, Implemented, Final, Obsolete). A draft is discussed on the community forum, submitted as a pull request, reviewed by the ZIP Editors, and given a number when merged. There are always at least two ZIP Editors, at least one of them from the Zcash Foundation.",
        source: `${ZIPS}, ZIP 0`,
        href: "https://zips.z.cash/zip-0000",
        verifiedOn: "2026-08-12",
      },
      {
        id: "funded-organisations",
        fact: "Three organisations appear by name in the consensus-level funding streams: Electric Coin Company, which manages the Bootstrap Project stream; the Zcash Foundation, which receives its own stream and administers Major Grants; and the Financial Privacy Foundation, which receives the Zcash Community Grants stream from NU6 onward. This is who consensus pays, not a statement about who controls the protocol — protocol changes go through the ZIP process.",
        source: `${ZIPS}, ZIP 214`,
        href: "https://zips.z.cash/zip-0214",
        verifiedOn: "2026-08-12",
      },
    ],
  },
  /*
   * What is proposed, as against what has shipped.
   *
   * We do not index a roadmap, but the ZIPs site and the Zcash project site publish it, so the agent
   * should be able to say what is proposed rather than refuse.
   *
   * One bucket, not two, because a topic renders whole: NU7's deployment, the ZIPs it deployed and
   * the vote on its scope are one subject, and splitting them would let a turn fetch one half without
   * the other. Not folded into `economics` (legislated history, ranges in force) or `governance`
   * (names no individual, while the Tachyon entry names its lead).
   *
   * NU7 activated on 2026-11-06, so its entries are settled history and stay here because a question
   * about NU7 routes here. What is still proposed (Tachyon, the NSM ZIPs still in Draft) is
   * `inFlight` (see that field). The vote's tally and its snapshot block are settled too.
   */
  roadmap: {
    note: `What Zcash is PROPOSING, the record of NU7, and the record of NU8. NU8 IS LIVE: it activated on mainnet at block 3,685,000 on 2026-12-17 (its entry says what it carries) — state it plainly. NU7 IS NO LONGER A PROPOSAL: it activated on mainnet at block 3,543,405 on 2026-11-06, its deployment ZIP 259 is Final, and the entries on its activation, the ZIPs it deployed, Zebra's release for it and the coinholder vote on its scope are settled — state them plainly. What is still proposed — NU9, Project Tachyon, and ZIP 234's issuance smoothing — is marked IN FLIGHT, and EVERYTHING MARKED IN FLIGHT CAN HAVE CHANGED SINCE IT WAS READ, which is the one thing no other bucket has to say — a ceremony's participant count is the same today as it was in 2016, while a Draft ZIP's status is a fact about a process still running. So each in-flight entry states the day it was read inside its own sentence, and the payload says how long ago that was: GIVE BOTH. "ZIP 234 is a Draft" is a claim about today that nobody here has checked today; "as read on 2026-12-04 ZIP 234 was a Draft" is what was actually read. For a ZIP's CURRENT status, call zip_index with every ZIP number the question involves in ONE call — it is re-read every six hours, and where it disagrees with a status here, it is newer. THREE THINGS ARE NEVER SAID FROM THIS BUCKET. Never give a MAINNET activation height or date for anything still proposed: none has one, a date invented here is worse than one invented anywhere else on this site because a reader can act on it, and a team's target is not a date. A TESTNET height that a deployment ZIP states may be given as that ZIP states it, with the day it was read. Never say a proposal will happen, will be included or will pass: a Draft ZIP is not a Final one, and a poll result is not consensus. And never let a proposal describe the chain as it is — the block subsidy, the halving schedule and the funding streams in force are chain_status 'halving' and zcash_reference 'economics'. ZIP 200 activation is by block height: a coinholder vote decides what gets proposed, not what consensus does. Give no Mainnet activation height and no date for anything whose Mainnet height has not been set.`,
    entries: [
      {
        /*
         * Settled: NU7 activated on 2026-11-06. Three sources agree: ZIP 259 (Final) for the heights,
         * the ZIPs index's "Settled Mainnet Network Upgrade" line for the activation, and this
         * explorer's node for the block time (/v1/blocks/3543405, timestamp 1793932442).
         *
         * No node release is named: a version in a settled fact goes stale with every upgrade. The
         * falsifier test in reference.test.ts holds this entry to the committed upgrade order, which
         * names NU7, and the height to the domain's NU7 constant.
         */
        id: "nu7-activated",
        fact: 'NU7 is a real mainnet upgrade: it activated at mainnet block 3,543,405, which this explorer\'s own node reports was mined 2026-11-06 02:34 UTC, and the ZIPs site\'s index, read on 2026-12-04, called it "the most recent settled Network Upgrade on Mainnet" (NU8 has activated since). ZIP 259 "Deployment of the NU7 Network Upgrade" is Final and sets ACTIVATION_HEIGHT (NU7) to 3,543,405 on Mainnet and 4,465,026 on Testnet. Per ZIP 259, NU7 reduces the block target spacing from 75 seconds to 25 seconds with per-pool and global shielded action limits (ZIP 218), removes 60% of transaction fees from circulation (ZIP 235), introduces the Network Sustainability Mechanism (ZIP 237), whose reissuance does not begin until Mainnet block 8,939,664, deploys ZIP 2008 with ZIP 207 revision 2 and ZIP 214 revision 3, and makes version 4 transactions invalid (ZIP 2003) — which is why, in its words, "funds remaining in the Sprout pool became unspendable". It introduced no new transaction format, and ZIP 259 says it "does not deploy ZIP 233 or ZIP 234".',
        source: `${ZIPS}, ZIP 259 "Deployment of the NU7 Network Upgrade" and the index's settled-upgrade line, with the block time from this explorer's own node`,
        href: "https://zips.z.cash/zip-0259",
        verifiedOn: "2026-12-04",
      },
      {
        /*
         * Settled: the Testnet-only release candidate of 2026-10-02 was superseded by the final
         * release, which carries the Mainnet height ZIP 259 sets — two independent documents agreeing.
         * The same release `domain/network-upgrade.ts` lists as able to follow NU7 on mainnet.
         *
         * No `href`: `guard.ts` does not let an answer link a release page of ZcashFoundation's (its
         * allowlist, `lib/answer-links.ts`, admits files of named Zcash repositories, and of others
         * only the address /ecosystem lists), and one citation is not reason enough to add it.
         *
         * "activates at" is quoted from notes written before activation; the entry states the
         * activation itself in the past tense.
         */
        id: "nu7-zebra-release",
        fact: 'The Zcash Foundation\'s Zebra 7.0.0, published on GitHub on 2026-10-22 and read there on 2026-12-04, is Zebra\'s first full release to support NU7 on Mainnet: its notes say it "supports the NU7 network upgrade on Mainnet, which activates at height 3,543,405", that it advertises network protocol version 170190, and that "Mainnet nodes must upgrade before the activation height to stay on the consensus chain". It superseded the Testnet-only release candidate Zebra 7.0.0-rc.0 of 2026-10-02, which set no Mainnet height, and NU7 activated at that height on 2026-11-06. Later releases have since superseded it: Zebra 7.1.0, published 2026-11-16, whose notes call it "a security release" with "no consensus changes", and Zebra 7.2.0, published 2026-12-01.',
        source:
          "the Zcash Foundation's release notes on GitHub for Zebra 7.0.0 (published 2026-10-22), 7.1.0 and 7.2.0",
        verifiedOn: "2026-12-04",
      },
      {
        /* Settled: read off block 3,685,000 on our own node, and the blocks after it. */
        id: "nu8-activated",
        fact: "NU8 is a real mainnet upgrade: it activated at mainnet block 3,685,000, which this explorer's own node reports was mined 2026-12-17 03:33 UTC. It had run on Testnet since block 4,726,000 (2026-12-11). NU8 brings version 7 transactions (ZIP 248), post-quantum transparent inputs and outputs (Bonsai, ZIPs 273 and 274), no new deposits into Sapling (ZIP 219), ZIP 233 removals into the NSM, and the FDLDF lockbox (ZIP 1018), which takes the 8% the Zcash Community Grants stream received until NU8. Existing transaction versions 5 and 6 stay valid. Its deployment document, ZIP 280, and ZIPs 273, 274 and 333 are Final, as read on 2026-12-30.",
        source: `${ZIPS}, ZIP 280 "Deployment of the NU8 Network Upgrade", with the block time from this explorer's own node`,
        href: "https://zips.z.cash/zip-0280",
        verifiedOn: "2026-12-30",
      },
      {
        /* One entry for both rules: read apart, each suggests the other pool as a destination. */
        id: "exits-only-pools",
        fact: "Two pools are exits-only: value can leave them and cannot enter. ORCHARD since NU6.3 (ZIP 2006): no transaction can add to its balance, ZEC already in it can be spent into Ironwood or to a transparent address, and an output inside Orchard may only return to the address that spent it, so one Orchard holder cannot pay another within the pool. SAPLING since NU8 (ZIP 219): no transaction can add to its balance, but ZEC already in Sapling can still pay any Sapling (zs1) address, including someone else's. So a zs1 address can still be paid, only from Sapling funds. ZEC leaving Sapling cannot go into Orchard, nor Orchard's into Sapling: Ironwood is the only shielded pool that takes new value. Existing funds can still be spent, and neither ZIP sets a date when that ends.",
        source: `${ZIPS}, ZIP 2006 "Restricting Transfers into the Orchard Pool" and ZIP 219 "Disabling Addition of New Value to the Sapling Chain Value Pool", both Final`,
        href: "https://zips.z.cash/zip-0219",
        verifiedOn: "2026-12-30",
      },
      {
        /*
         * Settled: NU7's scope is what ZIP 259 (Final) deployed. The index's old "NU7 ZIPs" section,
         * which listed them as "planned for deployment", is gone now that NU7 is settled. ZIPs dropped
         * from an earlier candidate list are stated rather than silently removed, because a reader who
         * remembers the old list will ask. Statuses are as each ZIP's own header and the index read on
         * the day.
         */
        id: "nu7-deployed-zips",
        fact: 'NU7\'s scope is settled. ZIP 259, Final, says "NU7 deploys all of the consensus changes specified in the ZIPs listed above, including Revision 2 of ZIP 207 and Revision 3 of ZIP 214": ZIP 218 25-second Block Target Spacing, ZIP 235 Remove 60% of Transaction Fees From Circulation, ZIP 237 Network Sustainability Mechanism: Halving-Preserving Issuance, ZIP 2003 Disallow version 4 transactions and ZIP 2008 Update to FS_FPF_ZCG_H3 address list, each Final as read on 2026-12-04. It also says "NU7 does not deploy ZIP 233 or ZIP 234". The longer candidate list read on 2026-08-27 narrowed to these: ZIP 230 (an earlier version 6 transaction format, replaced by ZIP 229) and ZIP 254 (an earlier NU7 deployment document) are Withdrawn, and ZIPs 231, 233, 234 and 2002 are Draft and were not part of NU7.',
        source: `${ZIPS}, ZIP 259's list of the ZIPs NU7 deploys, each listed ZIP's own header, and the index`,
        href: "https://zips.z.cash/zip-0259",
        verifiedOn: "2026-12-04",
      },
      {
        /* In flight: the deployment draft, open and unmerged. What it would carry is the quantum topic's. */
        id: "nu9-proposal",
        fact: 'NU9 is a proposed network upgrade, not a scheduled one. Its deployment draft (zips#1629), read on 2026-12-30, was an open pull request that leaves the activation height "To be determined" on both Testnet and Mainnet, and leaves the list of ZIPs it would deploy open "until those proposals are accepted". The teams building it say it would bring post-quantum proofs to the shielded pools (Hinoki) and a way to recover older notes, and they target January 2027. Those steps, with their status and sources, are in this reference\'s quantum topic.',
        source: `${ZIPS}' repository, the draft "Deployment of the NU9 Network Upgrade" (zips#1629)`,
        href: "https://github.com/zcash/zips/pull/1629",
        verifiedOn: "2026-12-30",
        inFlight: true,
      },
      {
        id: "nsm-proposals",
        fact: 'Five proposals concern how Zcash issues ZEC and removes it from circulation. As read on 2026-12-30: ZIP 235 "Remove 60% of Transaction Fees From Circulation" and ZIP 237 "Network Sustainability Mechanism: Halving-Preserving Issuance" are Final and were deployed by NU7, which activated at block 3,543,405 on 2026-11-06: from that block 60% of each block\'s transaction fees is removed from circulation into the NSM balance while, in ZIP 235\'s words, "the remaining 40% is directed as before", and, under the rules NU7 deployed, from block 8,939,664, the Mainnet NSM_REISSUANCE_HEIGHT ZIP 259 states, every block also issues a fixed portion of that balance on top of the halving schedule, whose step function ZIP 237 says "is retained unchanged". ZIP 233 "Network Sustainability Mechanism: Removing Funds From Circulation" is Final and ZIP 234 "Network Sustainability Mechanism: Issuance Smoothing" is Draft; neither was deployed by NU7 — ZIP 259 says NU7 "does not deploy ZIP 233 or ZIP 234" — so the halving schedule was kept rather than replaced by a smooth curve, matching the coinholder poll. NU8 then deployed ZIP 233 on 2026-12-17 (the NU8 entry), so its removals are in force; ZIP 234 is still only a proposal. ZIP 1016 "Community and Coinholder Funding Model" is Active. A document\'s status does not decide consensus: what is in force at a height is what the node enforces there.',
        source: `${ZIPS}, the headers of ZIPs 233, 234, 235, 237 and 1016, and ZIP 259`,
        href: "https://zips.z.cash/",
        verifiedOn: "2026-12-30",
        inFlight: true,
      },
      {
        /*
         * Zebra's release notes are the source for the relay minimums; github.com/ZcashFoundation is
         * not on `guard.ts`'s allowlist, so they are named and ZIP 2009 is the link.
         */
        id: "fee-proposal-and-relay-minimums",
        fact: "ZIP 317 \"Proportional Transfer Fee Mechanism\" defines the conventional fee: a marginal fee per logical action, with a minimum of two actions. It is a wallet standard, not consensus. As read on 2027-01-02, all its revisions are Active. The marginal fee is 1,000 zatoshis per logical action from Mainnet block 3,590,000, which this explorer's node reports was mined on 2026-11-19, and was 5,000 before it, so the minimum fee went from 10,000 to 2,000 zatoshis. ZIP 2009 \"Reduce Marginal Fee to 1000 Zatoshis and Raise the Weight Ratio Cap to 10\" made that change as Revision 2; it was marked Active on 2026-12-23. Revision 3 applies from NU8, block 3,685,000: one action per 160 bytes of transparent input rather than 150, and one per 800 bytes of post-quantum input. This explorer's node answered getstandardfee with 1,000 on 2027-01-02. Separately, each node's software sets the lowest fee it relays and mines. Zebra's release notes, read on 2027-01-02, say Zebra 7.2.0, released 2026-12-01, accepts and relays from 400 zatoshis per logical action with a minimum of 800 per transaction while its getstandardfee still recommends 1,000 to wallets. A relay minimum is one node's policy: it is neither consensus nor what wallets pay, and a valid block may include a transaction paying any fee. What transactions actually paid is a measurement, separate from both the convention and any relay minimum.",
        source: `${ZIPS}, ZIPs 317 and 2009, and Zebra's release notes for 7.2.0`,
        href: "https://zips.z.cash/zip-2009",
        verifiedOn: "2027-01-02",
        inFlight: true,
      },
      {
        /*
         * No `href`: the announcement is a Zcash Community Forum post, and `guard.ts` deliberately does
         * not let an answer link user-generated content at a host this project does not control; widening
         * the allowlist would make every future forum URL linkable, including one arriving in a payload.
         * The venue and posting date are named in prose instead. The z.cash NU7 page is not used as a
         * substitute because it does not mention the vote: a citation promises the document says the
         * thing.
         *
         * Deliberately absent: a duration (sources disagree, so the two dates are committed and the span
         * is not); a block-target figure from this source (the announcement states none; ZIP 218's is
         * cited above); ZIP numbers mapped onto ballot questions or percentages on the tally (our
         * inference and our arithmetic, not the organiser's); and any author handle.
         */
        id: "nu7-coinholder-vote",
        fact: "A coinholder vote on the scope of NU7 was announced on the Zcash Community Forum on 2026-08-05, ran from 2026-08-25 to 2026-09-14 19:00 UTC, and HAS CONCLUDED; the organiser posted the results in the same forum thread on 2026-09-14, read there on 2026-10-02. No page an answer may link publishes it, so it is named rather than linked. Eligibility was spendable shielded funds in Ironwood at the snapshot, mainnet block 3,459,350, so transparent, Sprout, Sapling or Orchard ZEC counted only if migrated first; the result was to stand only if at least 1,000,000 ZEC took part in at least one question, and the organiser reported participation well over that threshold. Votes were encrypted to at least ten validators, only the final tally being recoverable by at least two thirds of them. The published totals, in ZEC: issuance smoothing — preserve halvings 2,375,932.375, smooth the issuance curve 22,384.875, leave smoothing out of NU7 4,147.625, abstain 1,072.125; when NSM reissuance begins — February 2031 2,319,643.75, as soon as possible 70,239.625, February 2027 6,283, abstain 4,985.625; Sprout deprecation — immediately at NU7 activation 2,333,854.625, one year after the poll 13,787, set no date to disable version 4 transactions 49,820.875, abstain 1,683.75; faster block times — yes 2,397,669.375, no 141.625, abstain 1,652.25; scope — ship as soon as possible, removing any feature not implemented by the September 30 deadline, 2,382,601.5, delay until every approved feature is complete 12,707.5, do not support this NU7 plan 4, abstain 4,161.375. These are the published totals and no percentage is given here. A poll result is not consensus: what NU7 contains is what its deployment ZIP specifies and what activates.",
        source:
          "the NU7 coinholder vote thread on the Zcash Community Forum: the announcement posted 2026-08-05 and the organiser's results post of 2026-09-14",
        verifiedOn: "2026-10-02",
      },
      {
        id: "nu7-vote-snapshot-height",
        fact: "The NU7 coinholder vote’s eligibility snapshot is mainnet block 3,459,350, which this explorer’s own node reports was mined 2026-08-24 19:18 UTC. The announcement gives the height and the node gives the time, and the block is in this explorer’s index for a reader to re-fetch, so this is the one part of the vote that can be checked against the chain rather than against a document. A snapshot block’s timestamp is settled consensus and does not change, whatever the vote decided.",
        source:
          "the vote announcement's snapshot height, with the block time from this explorer's own node via /v1/blocks/{height}",
        href: "/api-docs#block-detail",
        verifiedOn: "2026-08-27",
      },
      {
        /*
         * The ZIPs index was read the same day for a Tachyon ZIP and lists none. Tachyon's
         * ML-KEM note encryption is the `quantum` topic's, read from the constant /quantum renders;
         * this entry points there rather than restating it.
         */
        id: "project-tachyon",
        fact: 'Project Tachyon is a proposed upgrade rather than a scheduled one: as read on 2026-12-04, the Zcash project site says it "proposes a scalability upgrade for the Zcash protocol: a new shielded pool that leverages proof-carrying data for high-bandwidth transaction aggregation and aggressive state pruning to cap validator state growth" and that "Its architecture accommodates full post-quantum privacy by decoupling from the attached payment protocol". The ZIPs site\'s index, read the same day, lists no Tachyon ZIP, and neither gives it an activation height or a date. Nothing about it is running on mainnet and nothing about it is consensus. The Zcash Foundation wrote on 2026-12-23 that its planned deployment is halted, "pending a major redesign". Its proposed post-quantum note encryption is in this reference\'s quantum topic.',
        source: `${ZCASH_SITE}, "Project Tachyon"`,
        href: "https://z.cash/ecosystem/project-tachyon/",
        verifiedOn: "2026-12-04",
        inFlight: true,
      },
      {
        /*
         * Tachyon's own site, kept separate from the entry above because its source is a different
         * document. Every quoted claim is on tachyon.z.cash, which is why that host is on `guard.ts`'s
         * allowlist.
         *
         * Only fragments read verbatim on the page are quoted: a quotation is a claim about what a
         * document says, and is never assembled from search snippets.
         */
        id: "tachyon-stated-goals",
        fact: 'Project Tachyon’s own site, read on 2026-12-25, describes it as "a proposed Zcash upgrade actively developed by community members" and states that it "shrinks transactions by two orders of magnitude", "removes runaway state growth for validators", yields "full post-quantum privacy" as a side-effect, and that "All network upgrades require community approval before activation". Every one of those is a stated goal of a proposal rather than a measurement of anything deployed: two orders of magnitude is what Tachyon says it aims at, and the page gives no throughput figure and no date. Never present one of them as a property Zcash has today.',
        source: "the Project Tachyon site at tachyon.z.cash",
        href: "https://tachyon.z.cash/",
        verifiedOn: "2026-12-25",
        inFlight: true,
      },
    ],
  },
  /*
   * Zcash's road to quantum security, read from `domain/quantum-roadmap.ts`, the constant `/quantum`
   * renders. Its own bucket rather than part of `roadmap`: that note is about NU7, and a topic
   * renders whole.
   */
  quantum: {
    note: `Zcash's QUANTUM READINESS, as /quantum states it: what is built, what is still exposed, and the main planned steps, each with its sources. ZCASH IS NOT QUANTUM-SECURE TODAY. Ironwood notes (NU6.3) carry what a future RECOVERY PROTOCOL would need to check them; that protocol is not deployed, so never say Ironwood funds are safe from or recoverable after a quantum attack — say they are built so a future recovery protocol can return them, if today's cryptography is switched off before quantum attacks are practical. Bonsai's post-quantum transparent spends are LIVE on mainnet since NU8 at block 3,685,000 (2026-12-17): they protect only funds moved to new post-quantum outputs, no security proof covers the whole scheme and parts still require review, so never call it proven, and asked about audits give both accounts its entry gives. Nothing else past the Ironwood note format is live or scheduled on mainnet: HINOKI (post-quantum proofs for the existing shielded pools), the recovery protocol and a PAUSE OF THE SAPLING POOL are proposals, Tachyon is on hold, ZIP 2007 and Epoch are research, and a team's target is not a date. A target or a proposed height the page prints may be quoted, always AS A TARGET with who set it, never as a schedule or an activation date. Never turn a step into a promise. Hinoki protects proofs and spends, NEVER the encryption of notes, so never say it makes Zcash or past payments private against a quantum attacker. Asked what a holder of Sapling or FROST funds should do, give what the cited notice asks, as that notice's request and with its day. Ironwood's balance is an UPPER BOUND on what a recovery could return: wallets build and check notes in the recoverable format, but the spend proof does not, so a note made by other software might not be recoverable. How much ZEC is in Ironwood, Orchard, Sapling and Sprout is a LIVE figure: chain_status 'supply', never from here.`,
    entries: [
      ...QUANTUM_ROADMAP.map(quantumStepEntry),
      ...QUANTUM_EXPOSURES.map(quantumExposureEntry),
    ],
  },
} as const satisfies Record<string, ReferenceTopic>;

export type ReferenceTopicName = keyof typeof REFERENCE_TOPICS;

export const REFERENCE_TOPIC_NAMES = Object.keys(REFERENCE_TOPICS) as ReferenceTopicName[];

/** The citation transcript entry for one fact. Resolved back to a link by `sourceLinkFor`. */
export const referenceEndpoint = (topic: ReferenceTopicName, id: string): string =>
  `reference:${topic}#${id}`;

const REFERENCE_ENDPOINT_RE = /^reference:([a-z]+)#([a-z0-9-]+)$/;

/**
 * The primary source behind one committed fact, or null if the transcript entry names none.
 *
 * A relative href (the genesis entry cites our own /analytics) is returned as-is, which is what
 * the rest of the citation machinery already expects and what `guard.ts` already allows.
 */
export function referenceSource(endpoint: string): { label: string; href: string } | null {
  const m = REFERENCE_ENDPOINT_RE.exec(endpoint);
  if (m === null) return null;
  const topic = REFERENCE_TOPICS[m[1] as ReferenceTopicName] as ReferenceTopic | undefined;
  if (topic === undefined) return null;
  const entry = topic.entries.find((e) => e.id === m[2]);
  if (entry === undefined) return null;
  /*
   * An entry with no linkable document yields no citation; `sourceLinkFor` and `dedupeSources`
   * treat null as "no source row". The provenance is not lost: `renderEntry` states it in the
   * payload and the prompt requires it be named in the sentence.
   */
  if (entry.href === undefined) return null;
  return { label: entry.citation ?? entry.source, href: entry.href };
}

/**
 * Whole UTC days from the day a source was read to `now`, or null if that is not a usable number.
 *
 * A future `verifiedOn` is a typo, so a negative result yields null rather than "READ -142 DAYS
 * AGO", which would read like a measurement. Null renders as "READ ON AN UNKNOWN DAY", loud
 * enough that somebody fixes the entry.
 */
function daysSince(verifiedOn: string, now: number): number | null {
  const read = Date.parse(`${verifiedOn}T00:00:00Z`);
  if (Number.isNaN(read)) return null;
  const days = Math.floor((now - read) / DAY_MS);
  return days < 0 ? null : days;
}

/** One entry as the model reads it, with its age if the process behind it is still running. */
function renderEntry(e: ReferenceEntry, now: number): string {
  const provenance =
    e.href === undefined
      ? `${e.source} — named, not linked: no page an answer may link publishes this`
      : e.source;
  const trailer = `\n  source: ${provenance} (read ${e.verifiedOn})`;
  if (e.inFlight !== true) return `- ${e.fact}${trailer}`;
  const days = daysSince(e.verifiedOn, now);
  const age =
    days === null
      ? "READ ON AN UNKNOWN DAY"
      : days === 0
        ? `READ TODAY, ${e.verifiedOn}`
        : `READ ${days} DAY${days === 1 ? "" : "S"} AGO, ON ${e.verifiedOn}`;
  /*
   * The prefix carries the age and nothing else; the instruction lives once in the topic's
   * preamble. The age is per entry because entries are re-read on different days; the rule is not.
   */
  return `- IN FLIGHT — ${age}.\n  ${e.fact}${trailer}`;
}

/**
 * One bucket as the model reads it.
 *
 * Deliberately no `<data>` envelope. The envelope says "what follows was retrieved and anyone may
 * have written it"; wrapping our own committed constants in it would teach the model to distrust
 * the one payload nobody can tamper with. It is a `<reference>` block instead, stated to be ours,
 * with the topic's note first.
 *
 * `now` is a parameter so tests can pin the age this prints, which is the freshness mechanism for
 * an in-flight entry. Defaulted, so `dispatch` passes nothing.
 */
export function renderReferenceTopic(
  name: ReferenceTopicName,
  now: number = Date.now(),
): {
  content: string;
  endpoints: string[];
} {
  const topic: ReferenceTopic = REFERENCE_TOPICS[name];
  const body = topic.entries.map((e) => renderEntry(e, now)).join("\n");
  /*
   * Conditional by design: a topic of settled facts must not be told its facts might have moved, or
   * the model learns to hedge the figures this module exists to state plainly. Keyed off the entries
   * themselves, so withdrawing the last `inFlight` removes the warning with no edit here.
   */
  const inFlightRule = topic.entries.some((e) => e.inFlight === true)
    ? `An entry marked IN FLIGHT is the state of a process still running: it was true when it was read and may not be now. State such a status WITH the day it was read, never as settled, and point a reader at the primary source for anything since.\n`
    : "";
  const content =
    `<note source="reference: ${name}">\n${topic.note}\n</note>\n` +
    `<reference topic="${name}">\n` +
    `These facts are committed in this explorer's own source, each transcribed from the primary source named beside it. They are NOT measurements from this explorer's index and NOTHING here was read from the Zcash node — say where a figure comes from. State these figures plainly; they are published and checkable. For anything this list does not cover, explain what you can qualitatively and give NO figure, date or name that is not written here.\n` +
    inFlightRule +
    `${body}\n</reference>`;
  return {
    content,
    endpoints: topic.entries.map((e) => referenceEndpoint(name, e.id)),
  };
}
