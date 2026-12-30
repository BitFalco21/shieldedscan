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
   * A limit on the step's claim, in small print under the step and stated with it by Zeno. Absent
   * when there is none.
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
  "https://zakura.com/",
  "https://bonsai.zakura.com/",
  "https://forum.zcashcommunity.com/",
  "https://shieldedlabs.net/",
  "https://zcash.github.io/ironwood/",
  "https://zcash.github.io/pqzcash/",
  "https://github.com/valargroup/",
  "https://github.com/zakura-core/",
];

const CHECKED = "2026-12-30";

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
const ZIP_280: QuantumSource = {
  label: "ZIP 280 · NU8 deployment",
  href: "https://zips.z.cash/zip-0280",
  prose: "ZIP 280",
};
const AMBER: QuantumSource = {
  label: "zips#1508 · Amber (draft)",
  href: "https://github.com/zcash/zips/pull/1508",
  prose: "the Amber draft ZIP (zips#1508)",
};
const HINOKI_POST: QuantumSource = {
  label: "Zakura, 29 Dec 2026 · Hinoki",
  href: "https://zakura.com/announcements/hinoki/",
  prose: "Zakura's Hinoki announcement",
};
const NU9_DRAFT: QuantumSource = {
  label: "zips#1629 · NU9 deployment (draft)",
  href: "https://github.com/zcash/zips/pull/1629",
  prose: "the NU9 deployment draft (zips#1629)",
};
const SAPLING_POST: QuantumSource = {
  label: "forum, 22 Dec 2026 · Sapling pause proposal",
  href: "https://forum.zcashcommunity.com/t/proposal-to-disable-sapling-withdrawals-on-jan-12th-until-quantum-recovery-goes-live/60414",
  prose: "the Sapling pause proposal on the Zcash Community Forum",
};
const FROST_POST: QuantumSource = {
  label: "Zcash Foundation, 23 Dec 2026 · FROST",
  href: "https://forum.zcashcommunity.com/t/frost-on-zcash-stop-new-deployments-and-move-funds-out-of-frost-multisigs-updated/60479",
  prose: "the Zcash Foundation's FROST notice on the Zcash Community Forum",
};
const INTERIM_PROTOCOL: QuantumSource = {
  label: "Post-Quantum Zcash book · shielded pools (first drafts)",
  href: "https://zcash.github.io/pqzcash/interim-pq-protocol/shielded.html",
  prose: "the Post-Quantum Zcash book's chapter on the interim shielded protocol",
};
const TACHYON_BOOK: QuantumSource = {
  label: "Tachyon book",
  href: "https://github.com/tachyon-zcash/tachyon/blob/main/book/src/revisit.md",
  prose: "the Tachyon book's deep-dive chapter",
};

/**
 * The proposed Sapling pause, as `/shielded` announces it: the block and day in the step below. If
 * the proposal is dropped or moved, edit both together.
 */
export const SAPLING_PAUSE = {
  stepId: "sapling-pause",
  height: 3_775_000,
  day: "12 January 2027",
} as const;

export const QUANTUM_ROADMAP: readonly QuantumStep[] = [
  {
    id: "ironwood-recoverable-notes",
    status: "live",
    stage: "mainnet",
    title: "Recoverable note format (Ironwood)",
    what: "Every new Ironwood note carries what a future recovery protocol would need to check it. Recovery itself is not deployed.",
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
    status: "proposed",
    stage: "proposed",
    title: "Recovery protocol",
    what: "Would let holders spend their notes after the old cryptography is switched off, by proving they know the wallet’s secret key. Not deployed.",
    covers: "Ironwood notes · draft circuits also cover Orchard and Sapling",
    not: "Sprout has only a first-draft design · funds in FROST multisigs",
    when: "Its authors target NU9, in January 2027, or a later upgrade · not scheduled",
    who: "Outlined in ZIP 2005 · circuits are in open pull requests",
    sources: [
      { label: "ZIP 2005", href: "https://zips.z.cash/zip-2005" },
      {
        label: "orchard#605 · Ironwood circuit",
        href: "https://github.com/zcash/orchard/pull/605",
        prose: "the recovery circuit pull request in the Orchard repository",
      },
      {
        label: "orchard#621 · Orchard circuit",
        href: "https://github.com/zcash/orchard/pull/621",
        prose: "the Orchard recovery circuit pull request",
      },
      {
        label: "orchard#622 · Sapling circuit",
        href: "https://github.com/zcash/orchard/pull/622",
        prose: "the Sapling recovery circuit pull request",
      },
      SAPLING_POST,
      FROST_POST,
    ],
    verifiedOn: CHECKED,
  },
  {
    id: "hinoki-proofs",
    status: "proposed",
    stage: "proposed",
    title: "Post-quantum proofs for the shielded pools (Hinoki)",
    what: "Hash-based proofs, about 68 kB per payment, to replace the elliptic-curve proofs. Ironwood would keep its balance, and its authors say funds in it stay spendable. Wallets would need an update, and existing notes would first go through a key switch. A prototype: two audits began on 28 Dec 2026 and formal verification is in progress.",
    covers: "Proofs for Ironwood, Orchard and Sapling · spends signed with a Bonsai variant",
    not: "Note encryption, which would still use elliptic curves",
    when: "Its authors target NU9, mid-January 2027 · not scheduled: the Post-Quantum Zcash book says no proof system is selected yet, the NU9 draft sets no height, no ZIP submitted for Hinoki",
    who: "Project Tachyon, Valar Group, Shielded Labs, ZODL",
    sources: [
      HINOKI_POST,
      {
        label: "Zakura · how Hinoki works",
        href: "https://zakura.com/pq/hinoki/",
        prose: "Zakura's Hinoki page",
      },
      {
        label: "Zakura · the plan for the shielded pools",
        href: "https://zakura.com/pq/",
        prose: "Zakura's plan for the shielded pools",
      },
      NU9_DRAFT,
      {
        label: "Post-Quantum Zcash book · Hinoki",
        href: "https://zcash.github.io/pqzcash/proof-systems/hinoki.html",
        prose: "the Post-Quantum Zcash book's chapter on Hinoki",
      },
      INTERIM_PROTOCOL,
    ],
    verifiedOn: CHECKED,
  },
  {
    id: SAPLING_PAUSE.stepId,
    status: "proposed",
    stage: "zip",
    title: "Pause of the Sapling pool",
    what: "A soft fork that would stop every Sapling transaction until a later upgrade lets holders recover their notes. Called precautionary: attacks on Sapling’s curves are getting cheaper, and none is known to be under way. On 22 Dec 2026 its authors, ten Zcash organisations, asked holders to move out before 12 January, to Ironwood or a post-quantum transparent address, and to move now if a key was exported from zcashd or has no seed phrase: recovery may not cover it. Moving out shows the amount.",
    covers: "The Sapling pool, against forged withdrawals",
    not: "Orchard, Ironwood and transparent funds are not affected",
    when: "Its authors target 12 January 2027, block 3,775,000 in a draft ZIP · not scheduled · could come sooner if attacks improve · advisory polls, 23 Dec 2026 to 5 Jan 2027",
    who: "Ten Zcash organisations, on the forum",
    sources: [
      SAPLING_POST,
      {
        label: "zips#1634 · Sapling pool freeze (draft)",
        href: "https://github.com/zcash/zips/pull/1634",
        prose: "the Sapling pool freeze draft (zips#1634)",
      },
    ],
    verifiedOn: CHECKED,
  },
  {
    id: "bonsai-transparent-signatures",
    status: "live",
    stage: "mainnet",
    title: "Post-quantum signatures for transparent spends (Bonsai)",
    what: "Hash-based signatures, a SPHINCS+ variant, 7,812 bytes each. No security proof covers the whole scheme, and its authors list parts that still require review.",
    covers: "Transparent funds moved to new post-quantum outputs",
    not: "Funds left at today's addresses",
    when: "NU8 · block 3,685,000 · 17 Dec 2026 · ZIPs 273, 274, 280 and 333 are Final",
    who: "Valar Group",
    caveat:
      "On audits, the sources differ: the Post-Quantum Zcash book says OtterSec and Zellic audited it, while its authors’ site says the construction has had no independent cryptographic review. We found no published report.",
    sources: [
      {
        label: "ZIP 274 · Bonsai",
        href: "https://zips.z.cash/zip-0274",
        prose: "ZIP 274",
      },
      ZIP_280,
      {
        label: "bonsai.zakura.com",
        href: "https://bonsai.zakura.com/",
        prose: "the Bonsai proposal site by Valar Group",
      },
      {
        label: "Bonsai repository · security status",
        href: "https://github.com/valargroup/bonsai",
        prose: "the Bonsai repository's security status by Valar Group",
      },
      {
        label: "Bonsai security notes",
        href: "https://github.com/valargroup/bonsai/blob/main/docs/security.md",
        prose: "the Bonsai repository's security notes by Valar Group",
      },
      {
        label: "Zakura v1.10.0 release notes",
        href: "https://github.com/zakura-core/zakura/releases/tag/v1.10.0",
        prose: "Zakura v1.10.0's release notes",
      },
      NU8_PROPOSAL,
      {
        label: "Post-Quantum Zcash book · Bonsai",
        href: "https://zcash.github.io/pqzcash/zoodles/spend-authorization/bonsai.html",
        prose: "the Post-Quantum Zcash book's chapter on Bonsai",
      },
    ],
    // Activation read off our own node's block 3,685,000.
    verifiedOn: CHECKED,
  },
  {
    id: "transparent-recovery",
    status: "research",
    stage: "research",
    title: "Recovery for transparent funds",
    what: "Would let funds at t1 and t3 addresses whose keys were never revealed be recovered. Weaker than Ironwood’s.",
    covers: "t1 and, in principle, t3 addresses",
    not: "P2PK, bare multisig · revealed keys, except under Amber: HD-wallet addresses, or addresses registered before the switch-off",
    when: "ZIP 2007 reserved, no draft · a separate draft, Amber, is open for review",
    who: "ZIP 2007's author · Amber: Sapling Technologies",
    sources: [
      {
        label: "ZIP 2007 · zips#1302",
        href: "https://github.com/zcash/zips/issues/1302",
        prose: "the ZIP 2007 issue in the ZIPs repository",
      },
      AMBER,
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
    when: "On hold, the Zcash Foundation wrote on 23 Dec 2026, “pending a major redesign” · not scheduled, no ZIP submitted",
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
      FROST_POST,
    ],
    verifiedOn: CHECKED,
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
    text: "RedDSA signatures, Halo 2 and Groth16 proofs, and Sapling, Orchard and Ironwood note commitments rest on elliptic curves. A quantum attacker could forge spends or create coins, Ironwood included. Proposed for NU9: hash-based proofs (Hinoki).",
    sources: [{ label: "ZIP 2005", href: "https://zips.z.cash/zip-2005" }, HINOKI_POST],
    verifiedOn: CHECKED,
  },
  {
    id: "exposed-note-encryption",
    title: "Note encryption",
    text: "A quantum attacker who learns one of your shielded addresses could recover its viewing key and read every payment that account has received or will receive, from the public chain. Ironwood included. Only an account whose addresses no attacker learns stays private. Hinoki would not change this. Proposed for new notes only: ML-KEM in Tachyon (on hold), and a draft ZIP for hybrid encryption in Ironwood and Sapling.",
    sources: [
      { label: "ZIP 2005", href: "https://zips.z.cash/zip-2005" },
      TACHYON_BOOK,
      FROST_POST,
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
    text: "Spending published the public key. No protection is adopted for funds left at such an address. A draft ZIP, Amber, would let some be recovered. ZIP 2005 says wallets should move funds into Ironwood. Unspent-from addresses are less exposed, not safe.",
    sources: [
      { label: "ZIP 2005", href: "https://zips.z.cash/zip-2005" },
      {
        label: "zips#1302",
        href: "https://github.com/zcash/zips/issues/1302",
        prose: "the ZIP 2007 issue in the ZIPs repository",
      },
      AMBER,
    ],
    verifiedOn: CHECKED,
  },
  {
    id: "exposed-old-pools",
    title: "Sprout, Sapling and Orchard",
    text: "No recovery path is adopted, and the draft designs are not fully analysed. Sapling and Orchard funds need to move to Ironwood before the old protocols are switched off. No new ZEC can enter Sapling since NU8, and a pause of its withdrawals is proposed.",
    sources: [
      { label: "ZIP 2005", href: "https://zips.z.cash/zip-2005" },
      ZIP_280,
      SAPLING_POST,
      INTERIM_PROTOCOL,
    ],
    verifiedOn: CHECKED,
  },
  {
    id: "exposed-frost",
    title: "Shielded multisig (FROST)",
    text: "The planned recovery does not cover ZEC held under FROST keys. On 23 Dec 2026 (updated 29 Dec) the Zcash Foundation asked holders to move it now, to a regular Ironwood account or a post-quantum transparent multisig, which is public.",
    sources: [FROST_POST],
    verifiedOn: CHECKED,
  },
];
