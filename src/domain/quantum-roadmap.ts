/**
 * Zcash's road to quantum security, step by step: the one source for `/quantum` and for Zeno's
 * `zcash_reference` 'quantum' topic, so the page and the agent cannot disagree.
 *
 * Every step was checked against its sources on `verifiedOn`. A step is live, scheduled (it names
 * the mainnet height), a proposal or research, and the page says which above the list. When a
 * status moves, re-read the sources and edit the step and its day together.
 */

/** Where a step stands, in the order a change reaches the chain. */
export const QUANTUM_STAGES = ["research", "proposed", "zip", "testnet", "mainnet"] as const;
export type QuantumStage = (typeof QUANTUM_STAGES)[number];

/**
 * The badge: shipped, scheduled for a mainnet height, proposed for an upgrade, or still being
 * researched.
 */
export type QuantumStatus = "live" | "scheduled" | "proposed" | "research";

export interface QuantumSource {
  /** How the page names it. */
  label: string;
  href: string;
  /**
   * How Zeno names it, where `label` would not serve: a bare host such as "bonsai.zakura.com" is
   * removed by the answer sanitiser, and a status beside a ZIP's number ("· Final") is the page's
   * detail, not the document's name. It is also the citation shown under an answer that links this
   * source. Absent where the label already reads as the document's name.
   */
  prose?: string;
}

export interface QuantumStep {
  /** Stable slug: Zeno's citation names it. */
  id: string;
  status: QuantumStatus;
  stage: QuantumStage;
  title: string;
  what: string;
  covers: string;
  not: string;
  when: string;
  who: string;
  /**
   * A limit on the step's claim that the page states elsewhere (the hero) and Zeno states with the
   * step. Absent when there is none.
   */
  caveat?: string;
  /** The first is the primary source; every one was opened on `verifiedOn`. */
  sources: readonly [QuantumSource, ...QuantumSource[]];
  /** The UTC day the sources were read. */
  verifiedOn: string;
  /** A scheduled step's mainnet activation height: from it the step is live on mainnet. */
  mainnetHeight?: number;
}

/**
 * A step's status and stage at mainnet `height`: a scheduled step is live, at the mainnet stage,
 * once the chain reaches its height. Null (no height read) keeps the committed status.
 */
export function quantumStepAt(
  step: QuantumStep,
  height: number | null,
): { status: QuantumStatus; stage: QuantumStage } {
  const reached =
    step.status === "scheduled" &&
    step.mainnetHeight !== undefined &&
    height !== null &&
    height >= step.mainnetHeight;
  return reached
    ? { status: "live", stage: "mainnet" }
    : { status: step.status, stage: step.stage };
}

/**
 * The hosts a step may cite. Exact strings (a path prefix for GitHub organisations), so a lookalike
 * host fails `quantum-roadmap.test.ts`.
 */
export const QUANTUM_SOURCE_HOSTS: readonly string[] = [
  "https://zips.z.cash/",
  "https://z.cash/",
  "https://github.com/zcash/",
  "https://github.com/tachyon-zcash/",
  "https://tachyon.z.cash/",
  "https://bonsai.zakura.com/",
  "https://forum.zcashcommunity.com/",
  "https://shieldedlabs.net/",
  "https://zcash.github.io/ironwood/",
  "https://github.com/valargroup/",
  "https://github.com/zakura-core/",
];

const CHECKED = "2026-12-03";

const ZIP_2005: QuantumSource = {
  label: "ZIP 2005 · Final",
  href: "https://zips.z.cash/zip-2005",
  prose: "ZIP 2005",
};
const NU8_PROPOSAL: QuantumSource = {
  label: "forum NU8 proposal",
  href: "https://forum.zcashcommunity.com/t/vision-for-january-2027/59124",
  prose: "the NU8 proposal on the Zcash Community Forum",
};
const TACHYON_BOOK: QuantumSource = {
  label: "Tachyon book",
  href: "https://github.com/tachyon-zcash/tachyon/blob/main/book/src/revisit.md",
  prose: "the Tachyon book's deep-dive chapter",
};

export const QUANTUM_ROADMAP: readonly QuantumStep[] = [
  {
    id: "ironwood-recoverable-notes",
    status: "live",
    stage: "mainnet",
    title: "Recoverable note format (Ironwood)",
    what: "Every new Ironwood note carries what a future recovery protocol would need to check it. Recovery itself is not built.",
    covers: "Ironwood notes",
    not: "Sprout, Sapling, Orchard, transparent",
    when: "NU6.3 · block 3,428,143 · 28 Jul 2026",
    who: "ZIP 2005's authors",
    caveat:
      "ZIP 2005 makes this format the rule for every Ironwood note, and a receiving wallet checks it on decryption. The spend proof does not itself enforce the derivation of a note's commitment randomness; a future recovery statement would. A note built otherwise would fail that check, so the ZEC held in Ironwood is an upper bound on what recovery could return.",
    sources: [
      ZIP_2005,
      { label: "ZIP 258 · NU6.3 deployment", href: "https://zips.z.cash/zip-0258" },
      {
        label: "Ironwood book · quantum recoverability",
        href: "https://zcash.github.io/ironwood/concepts/quantum-recoverability.html",
        prose: "the Ironwood book's chapter on quantum recoverability",
      },
    ],
    verifiedOn: CHECKED,
  },
  {
    id: "recovery-protocol",
    status: "research",
    stage: "research",
    title: "Recovery protocol",
    what: "The protocol that would let Ironwood holders reclaim funds after the old cryptography is switched off.",
    covers: "Ironwood notes",
    not: "Every other pool",
    when: "No date · “to be introduced, potentially, in a future upgrade”",
    who: "Outlined in ZIP 2005 · no builder named",
    sources: [{ label: "ZIP 2005", href: "https://zips.z.cash/zip-2005" }],
    verifiedOn: CHECKED,
  },
  {
    id: "bonsai-transparent-signatures",
    status: "scheduled",
    stage: "testnet",
    title: "Post-quantum signatures for transparent spends (Bonsai)",
    what: "Hash-based signatures, a SPHINCS+ variant, 7,812 bytes each as read. Its authors: no security proof or outside review yet.",
    covers: "Transparent funds moved to new post-quantum outputs",
    not: "Funds left at today's addresses",
    when: "Live on testnet from NU8 at block 4,726,000 (2026-12-11) · on mainnet with NU8 at block 3,685,000, set in Zakura v1.10.0 · no ZIP submitted",
    who: "Valar Group",
    sources: [
      {
        label: "bonsai.zakura.com",
        href: "https://bonsai.zakura.com/",
        prose: "the Bonsai proposal site by Valar Group",
      },
      {
        label: "Bonsai repository",
        href: "https://github.com/valargroup/bonsai",
        prose: "the Bonsai repository's README by Valar Group",
      },
      {
        label: "Zakura v1.10.0 release notes",
        href: "https://github.com/zakura-core/zakura/releases/tag/v1.10.0",
        prose: "Zakura v1.10.0's release notes",
      },
      NU8_PROPOSAL,
    ],
    // Testnet's activation read off our testnet node's block 4,726,000 on 2026-12-11; the mainnet
    // height from Zakura v1.10.0's notes on 2026-12-14. NU8 carries the same rules on both.
    verifiedOn: "2026-12-14",
    mainnetHeight: 3_685_000,
  },
  {
    id: "transparent-recovery",
    status: "research",
    stage: "research",
    title: "Recovery for transparent funds",
    what: "Would let funds at t1 and t3 addresses whose keys were never revealed be recovered. Weaker than Ironwood’s.",
    covers: "t1 and, in principle, t3 addresses",
    not: "Revealed keys, P2PK, bare multisig",
    when: "ZIP number reserved · no draft",
    who: "ZIP 2007's author",
    sources: [
      {
        label: "ZIP 2007 · zips#1302",
        href: "https://github.com/zcash/zips/issues/1302",
        prose: "the ZIP 2007 issue in the ZIPs repository",
      },
    ],
    verifiedOn: CHECKED,
  },
  {
    id: "tachyon-ml-kem",
    status: "proposed",
    stage: "proposed",
    title: "Tachyon pool with post-quantum key encapsulation",
    what: "A new shielded pool. The payment protocol it targets sends notes under keys agreed with ML-KEM.",
    covers: "Encryption of new Tachyon notes",
    not: "Ciphertexts already on chain, signatures, proofs",
    when: "No date on z.cash's Project Tachyon page · proposed on the forum for NU8, target late January 2027, but NU8 as set for mainnet adds no new pool · not scheduled, no ZIP submitted",
    who: "Project Tachyon",
    sources: [
      TACHYON_BOOK,
      /*
       * Zcash's own Tachyon page, in place of tachyon.z.cash/roadmap/, which answered GitHub's
       * "Site not found" on 2026-12-04. The page gives no date; the ZIPs index lists no Tachyon ZIP.
       */
      {
        label: "z.cash · Project Tachyon",
        href: "https://z.cash/ecosystem/project-tachyon/",
        prose: "Zcash's Project Tachyon page",
      },
      NU8_PROPOSAL,
    ],
    // Re-read on its own day: the book, the z.cash page, the forum proposal and the ZIPs index.
    verifiedOn: "2026-12-04",
  },
  {
    id: "epoch-pq-shielded-pool",
    status: "research",
    stage: "research",
    title: "Post-quantum shielded pool (Epoch)",
    what: "A shielded protocol with post-quantum proofs. Next: choose between a hash-based STARK and a lattice-based SNARK.",
    covers: "Shielded spends and proofs",
    not: "Transparent",
    when: "Choice planned by end of January 2027 · implementation targeted end of 2027, as a basis for a possible upgrade",
    who: "Shielded Labs",
    sources: [
      {
        label: "Shielded Labs, 1 Oct 2026",
        href: "https://shieldedlabs.net/epoch-future-proof-cryptography-for-zcash/",
      },
      {
        label: "Shielded Labs, 25 Nov 2026",
        href: "https://shieldedlabs.net/epoch-post-quantum-shielded-pool/",
      },
    ],
    verifiedOn: CHECKED,
  },
];

/** What no pool protects yet. One block each on the page. */
export interface QuantumExposure {
  id: string;
  title: string;
  text: string;
  /** Where the claim is checked. Not printed on the page; Zeno cites it. */
  sources: readonly [QuantumSource, ...QuantumSource[]];
  verifiedOn: string;
}

export const QUANTUM_EXPOSURES: readonly QuantumExposure[] = [
  {
    id: "exposed-spends-proofs",
    title: "Spends, proofs and commitments",
    text: "RedDSA signatures, Halo 2 and Groth16 proofs, and Sapling, Orchard and Ironwood note commitments rest on elliptic curves. A quantum attacker could forge spends or create coins, Ironwood included. Being researched: a post-quantum shielded pool.",
    sources: [{ label: "ZIP 2005", href: "https://zips.z.cash/zip-2005" }],
    verifiedOn: CHECKED,
  },
  {
    id: "exposed-note-encryption",
    title: "Note encryption",
    text: "A quantum attacker who learns one of your shielded addresses could recover its viewing key and read every payment that account has received or will receive, from the public chain. Ironwood included. Only an account whose addresses no attacker learns stays private. Proposed for new notes only: ML-KEM in Tachyon, and a draft ZIP for hybrid encryption in Ironwood and Sapling.",
    sources: [
      { label: "ZIP 2005", href: "https://zips.z.cash/zip-2005" },
      TACHYON_BOOK,
      {
        label: "zips#1499 · Full Post-Quantum Privacy (draft)",
        href: "https://github.com/zcash/zips/pull/1499",
        prose: "the draft ZIPs for full post-quantum privacy (zips#1499)",
      },
    ],
    verifiedOn: CHECKED,
  },
  {
    id: "exposed-spent-transparent",
    title: "Transparent addresses that have spent",
    text: "Spending published the public key. Funds left at such an address have no protection planned: ZIP 2005 says wallets should move funds into Ironwood. Unspent-from addresses are less exposed, not safe.",
    sources: [
      { label: "ZIP 2005", href: "https://zips.z.cash/zip-2005" },
      {
        label: "zips#1302",
        href: "https://github.com/zcash/zips/issues/1302",
        prose: "the ZIP 2007 issue in the ZIPs repository",
      },
    ],
    verifiedOn: CHECKED,
  },
  {
    id: "exposed-old-pools",
    title: "Sprout, Sapling and Orchard",
    text: "No recovery path. Sapling and Orchard funds need to move to Ironwood before the old protocols are switched off.",
    sources: [{ label: "ZIP 2005", href: "https://zips.z.cash/zip-2005" }],
    verifiedOn: CHECKED,
  },
];
