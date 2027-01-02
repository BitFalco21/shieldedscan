import type { AddressCard, BlockCard, CardSide, TxCard } from "@/domain";

/**
 * Cards for the tests, awkward on purpose: amounts with every decimal, the longest address, a side
 * the API cut short, a pool beside another, a pending transaction, and figures that are not known.
 */

const T1 = "t1MYTMeWnm791LjZBAF9hxRLuT8VUssgWbH";
const T2 = "t1gsBrGZGMyDGZw2icGnMpVBuEGVWip5kH8";
const T3 = "t3cFfPt1Bcvgez9ZbMBFWeZsskxTkPzGCow";
/** As long as a unified address with one post-quantum receiver. */
const TU = `tu1${"qz8k4m7x".repeat(9)}`;
const NO_ENTRIES: CardSide = {
  entries: 0,
  whole: { totalZat: 0, addresses: 0, named: [], unnamed: { entries: 0, zat: 0 } },
};
const named = (address: string, zat: number, entries = 1, postQuantum = false) => ({
  address,
  zat,
  entries,
  postQuantum,
});

export const SHIELDING_CARD: TxCard = {
  v: 1,
  kind: "transaction",
  txid: "61385de528d57213acf778e14fbb2dcff5c68a5b3c25b74a9a489c4c6419ca80",
  txKind: "mixed",
  label: "SHIELDING",
  block: { height: 3_729_634, timestamp: 1_798_593_402 },
  asOf: 1_798_888_540,
  feeZat: 11_000,
  inputs: {
    entries: 9,
    whole: {
      totalZat: 1_611_379_660_000,
      addresses: 1,
      named: [named(T1, 1_611_379_660_000, 9)],
      unnamed: { entries: 0, zat: 0 },
    },
  },
  outputs: NO_ENTRIES,
  pools: { from: [], to: [{ pool: "ironwood", zat: 1_611_379_649_000 }], also: [] },
  restZat: 0,
  limit: "Who holds it inside Ironwood, and where it goes next.",
  limitLabel: "NOT ON CHAIN",
};

export const MIGRATION_CARD: TxCard = {
  ...SHIELDING_CARD,
  txid: "f92c30a7".repeat(8),
  txKind: "shielded",
  label: "SHIELDED",
  feeZat: 4_000,
  inputs: NO_ENTRIES,
  pools: {
    from: [{ pool: "sapling", zat: 10_000_000_000_000 }],
    to: [{ pool: "ironwood", zat: 9_999_999_996_000 }],
    also: [],
  },
  limit:
    "Who moved it. The amount is the pools’ own published balances, so naming it reveals no one.",
};

export const HIDDEN_CARD: TxCard = {
  ...MIGRATION_CARD,
  txid: "d8d0d84c".repeat(8),
  pools: {
    from: [{ pool: "ironwood", zat: "hidden" }],
    to: [{ pool: "ironwood", zat: "hidden" }],
    also: [],
  },
  limit:
    "The amount, the parties and the memo — readable only by the parties and holders of a viewing key.",
};

/** Transparent value and three pools, one of them unsettled, and a side of many addresses. */
export const CROWDED_CARD: TxCard = {
  ...SHIELDING_CARD,
  txid: "c860a7e8".repeat(8),
  label: "MIXED",
  feeZat: 123_456_789,
  inputs: { entries: 13_538, whole: null },
  outputs: {
    entries: 7,
    whole: {
      totalZat: 97_341_475_813_123,
      addresses: 3,
      named: [named(TU, 97_341_475_000_001, 4, true), named(T3, 812_345), named(T2, 777, 1)],
      unnamed: { entries: 1, zat: 0 },
    },
  },
  pools: {
    from: [{ pool: "sapling", zat: 10_554_966_347 }],
    to: [{ pool: "orchard", zat: 1 }],
    also: [
      { pool: "ironwood", zat: 0 },
      { pool: "sprout", zat: "not-carried" },
    ],
  },
  restZat: null,
  limit: "One overall direction — the pools moved opposite ways, so none is claimed.",
};

export const COINBASE_CARD: TxCard = {
  ...SHIELDING_CARD,
  txid: "d8991265".repeat(8),
  txKind: "coinbase",
  label: "COINBASE",
  feeZat: null,
  inputs: NO_ENTRIES,
  outputs: {
    entries: 900,
    whole: {
      totalZat: 41_687_868,
      addresses: 899,
      named: [],
      unnamed: { entries: 0, zat: 0 },
    },
  },
  pools: { from: [], to: [], also: [] },
  restZat: null,
  limit: "Nothing withheld: a coinbase spends no input, and every output it pays is public.",
  limitLabel: "ON CHAIN",
};

/** In no block, its fee not known. */
export const PENDING_CARD: TxCard = {
  ...SHIELDING_CARD,
  txid: "0badc0de".repeat(8),
  txKind: "transparent",
  label: "TRANSPARENT",
  block: null,
  feeZat: null,
  outputs: {
    entries: 2,
    whole: {
      totalZat: 1_611_379_000_000,
      addresses: 2,
      named: [named(T3, 1_611_000_000_000), named(T1, 379_000_000)],
      unnamed: { entries: 0, zat: 0 },
    },
  },
  pools: { from: [], to: [], also: [] },
  restZat: null,
  limit: "Which output is the payment and which is change.",
};

/** Value left the pool and no side shows where it went. */
export const REMOVED_CARD: TxCard = {
  ...MIGRATION_CARD,
  txid: "233233ab".repeat(8),
  feeZat: 10_000,
  pools: { from: [{ pool: "ironwood", zat: 500_000_000 }], to: [], also: [] },
  restZat: 499_990_000,
};

export const BLOCK_CARD: BlockCard = {
  v: 1,
  kind: "block",
  height: 3_729_634,
  hash: "000000000044429beff76ac06aabccb7abca21f9aa29780c7ee2f5533abc4127",
  timestamp: 1_798_593_402,
  miner: { kind: "transparent", address: "t1SqwRAAdSig6dE4EBPLonAait219VmkUjP" },
  minerRewardZat: 41_687_868,
  feesZat: 53_000,
  txCount: 8,
  contents: { transparent: 3, mixed: 4, shielded: 1 },
};

export const BUSY_BLOCK_CARD: BlockCard = {
  ...BLOCK_CARD,
  height: 1_707_210,
  hash: "0".repeat(64),
  miner: { kind: "shielded", address: null },
  minerRewardZat: null,
  feesZat: null,
  txCount: 2_512,
  contents: { transparent: 12, mixed: 0, shielded: 2_500 },
};

export const ADDRESS_CARD: AddressCard = {
  v: 1,
  kind: "address",
  addressKind: "transparent",
  address: T2,
  balanceZat: 46_404_734_609_700,
  totalReceivedZat: 973_414_758_131_200,
  totalSentZat: 927_010_023_521_500,
  txCount: null,
  rank: 2,
  noRank: null,
  rankHeight: 3_741_406,
  firstSeen: 1_763_036_638,
  partial: false,
  asOf: 1_798_888_553,
};

export const QUANTUM_CARD: AddressCard = {
  ...ADDRESS_CARD,
  addressKind: "post-quantum",
  address: TU,
  balanceZat: 1,
  totalReceivedZat: 1,
  totalSentZat: 0,
  txCount: 1,
  rank: null,
  noRank: "not-listed",
  partial: true,
};
