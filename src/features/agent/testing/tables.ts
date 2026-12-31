import type { ExchangeTable, LargestTable, PoolTable } from "@/domain";

/**
 * One table of each kind for the tests, awkward on purpose: an exchange first seen inside the
 * window, one never read, a zero, a balance below one ZEC, a long pool name, a pool with no reward
 * read, two equal amounts, an amount with every decimal, and more transactions than are first shown.
 */

const ZEC = 100_000_000;

export const EXCHANGES_TABLE: ExchangeTable = {
  v: 1,
  kind: "exchanges",
  request: {
    table: "exchanges",
    range: "30d",
    from: "2026-12-02",
    to: null,
    sort: "held",
    order: "highest",
    only: null,
  },
  closing: { day: "2026-12-31", height: 3_734_552 },
  changeFrom: { day: "2026-12-01", height: 3_632_687 },
  unfinished: true,
  rows: [
    {
      id: "coinbase",
      addresses: 34,
      heldZat: 1_448_530 * ZEC,
      changeZat: -56_227 * ZEC,
      firstSeen: null,
    },
    {
      id: "binance",
      addresses: 11,
      heldZat: 1_068_094 * ZEC,
      changeZat: 71_034 * ZEC,
      firstSeen: null,
    },
    {
      id: "gemini",
      addresses: 5,
      heldZat: 585_637 * ZEC,
      changeZat: -347_551 * ZEC,
      firstSeen: null,
    },
    { id: "kraken", addresses: 9, heldZat: 201_893 * ZEC, changeZat: 0, firstSeen: null },
    {
      id: "okx",
      addresses: 1,
      heldZat: 93_260 * ZEC,
      changeZat: null,
      firstSeen: "2026-12-10",
    },
    { id: "bitget", addresses: 1, heldZat: 32_002 * ZEC, changeZat: 1, firstSeen: null },
    { id: "gate", addresses: 2, heldZat: 1, changeZat: 1, firstSeen: null },
    { id: "kucoin", addresses: 3, heldZat: null, changeZat: null, firstSeen: null },
  ],
  total: {
    heldZat: 3_429_416 * ZEC + 1,
    heldCovers: 7,
    changeZat: -332_744 * ZEC + 2,
    changeCovers: 6,
  },
};

export const POOLS_TABLE: PoolTable = {
  v: 1,
  kind: "mining-pools",
  request: {
    table: "mining-pools",
    range: "30d",
    from: "2026-12-02",
    to: null,
    sort: "blocks",
    order: "highest",
    only: null,
  },
  fromDay: "2026-12-02",
  toDay: "2026-12-31",
  unfinished: true,
  blocks: 100_000,
  days: { computed: 30, expected: 30 },
  rows: [
    { id: "viabtc", blocks: 48_000, pct: 48, rewardZat: 20_000 * ZEC },
    { id: "foundry", blocks: 38_000, pct: 38, rewardZat: 21_000 * ZEC },
    { id: "zec-mining-pool", blocks: 2_184, pct: 2.184, rewardZat: null },
    { id: "nicehash", blocks: 16, pct: 0.016, rewardZat: 7 * ZEC },
  ],
  rest: [
    { kind: "unattributed", blocks: 11_000, pct: 11, rewardZat: 4_000 * ZEC },
    { kind: "unnamed-shielded", blocks: 790, pct: 0.79, rewardZat: 300 * ZEC },
    { kind: "no-address", blocks: 10, pct: 0.01, rewardZat: null },
  ],
};

export const LARGEST_TABLE: LargestTable = {
  v: 1,
  kind: "largest-transactions",
  request: {
    table: "largest-transactions",
    range: "all",
    from: null,
    to: null,
    by: "transparent",
    rows: 12,
  },
  coverage: ["2026-12-31 is counted only up to 11:41Z."],
  rows: Array.from({ length: 12 }, (_, i) => ({
    txid: i.toString(16).repeat(64),
    zat: i === 0 ? 872_943 * ZEC + 1_234_567 : i < 3 ? 800_000 * ZEC : (700_000 - i) * ZEC + i,
    txKind: "transparent" as const,
    height: 2_848_699 + i,
    timestamp: 1_741_579_858 + i * 86_400,
  })),
  tiedAtEnd: true,
  counted: 13_943_312,
  unmeasured: 3,
};
