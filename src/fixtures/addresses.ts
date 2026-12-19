import type { AddressInfo, PqPolicy } from "@/domain";
import {
  ADDR_ALICE,
  ADDR_BOB,
  ADDR_FS_BOOTSTRAP,
  ADDR_FS_FOUNDATION,
  ADDR_FS_GRANTS,
  ADDR_MINER,
  ADDR_MINER_B,
  ADDR_MINER_C,
  ADDR_SAPLING,
  ADDR_VAULT,
  ADDR_PQ,
  ADDR_PQ_MULTI,
  PQ_KEY,
  PQ_LOCK,
  PQ_MULTI_KEYS,
  PQ_MULTI_LOCK,
  hex64,
} from "./ids";
import { transactions } from "./transactions";

/**
 * The pages for coinbase payees — the three pools and the three funding streams — are
 * derived from the coinbases that actually paid them rather than restated by hand, so a
 * miner's page can never disagree with the blocks the list page credits to it.
 *
 * Coinbase output only, and nothing spent: these fixture addresses exist to be the far end
 * of the blocks list's MINER column.
 */
function coinbasePayee(address: string): AddressInfo {
  const paid = transactions.filter(
    (tx) => tx.isCoinbase && tx.transparentOutputs.some((o) => o.address === address),
  );
  const receivedZat = paid.reduce(
    (total, tx) =>
      total +
      tx.transparentOutputs.reduce((sum, o) => (o.address === address ? sum + o.valueZat : sum), 0),
    0,
  );
  return {
    kind: "transparent",
    address,
    balanceZat: receivedZat,
    totalReceivedZat: receivedZat,
    totalSentZat: 0,
    txids: paid.map((tx) => tx.txid),
  };
}

export const addresses: AddressInfo[] = [
  {
    kind: "transparent",
    address: ADDR_ALICE,
    balanceZat: 4_220_090_000,
    totalReceivedZat: 9_900_000_000,
    totalSentZat: 5_679_910_000,
    txids: [hex64("77d10b12"), hex64("e09a44f7c21b88e0d3a6"), hex64("f2a0c4b7")],
  },
  // The two senders of f2a0c4b7: spent in full there, after receipts this fixture does not hold.
  {
    kind: "transparent",
    address: "t1SenderOneFixtureAddress0001",
    balanceZat: 0,
    totalReceivedZat: 70_000_000,
    totalSentZat: 70_000_000,
    txids: [hex64("f2a0c4b7")],
  },
  {
    kind: "transparent",
    address: "t1SenderTwoFixtureAddress0002",
    balanceZat: 0,
    totalReceivedZat: 30_010_000,
    totalSentZat: 30_010_000,
    txids: [hex64("f2a0c4b7")],
  },
  {
    kind: "transparent",
    address: ADDR_BOB,
    balanceZat: 5_610_210_000,
    totalReceivedZat: 5_610_210_000,
    totalSentZat: 0,
    txids: [hex64("77d10b12"), hex64("c4de5512"), hex64("aa01")],
  },
  ...[
    ADDR_MINER,
    ADDR_MINER_B,
    ADDR_MINER_C,
    ADDR_FS_FOUNDATION,
    ADDR_FS_BOOTSTRAP,
    ADDR_FS_GRANTS,
  ].map(coinbasePayee),
  {
    kind: "transparent",
    address: ADDR_VAULT,
    balanceZat: 6_500_000_000,
    totalReceivedZat: 12_000_000_000,
    totalSentZat: 5_500_000_000,
    txids: [hex64("aa07"), hex64("aa01")],
  },
  { kind: "sapling", address: ADDR_SAPLING },
  postQuantumPayee(PQ_LOCK, ADDR_PQ, { required: 1, keys: [PQ_KEY] }),
  postQuantumPayee(PQ_MULTI_LOCK, ADDR_PQ_MULTI, {
    required: 2,
    keys: PQ_MULTI_KEYS,
  }),
];

/** A post-quantum fixture address, totalled from the transactions that touch its lock. */
function postQuantumPayee(lock: string, address: string, policy: PqPolicy): AddressInfo {
  const touching = transactions.filter(
    (tx) =>
      tx.transparentInputs.some((i) => i.pqLock === lock) ||
      tx.transparentOutputs.some((o) => o.pqLock === lock),
  );
  const sum = (sides: { valueZat: number; pqLock?: string }[]) =>
    sides.reduce((total, s) => (s.pqLock === lock ? total + s.valueZat : total), 0);
  const received = touching.reduce((t, tx) => t + sum(tx.transparentOutputs), 0);
  const sent = touching.reduce((t, tx) => t + sum(tx.transparentInputs), 0);
  const heights = touching.map((tx) => tx.blockHeight ?? 0).sort((a, b) => a - b);
  const at = (h: number | undefined) => {
    const tx = touching.find((t) => t.blockHeight === h);
    return h === undefined || !tx ? null : { height: h, timestamp: tx.timestamp };
  };
  return {
    kind: "post-quantum",
    address,
    lock: lock,
    balanceZat: received - sent,
    totalReceivedZat: received,
    totalSentZat: sent,
    txCount: touching.length,
    spendCount: touching.reduce(
      (n, tx) => n + tx.transparentInputs.filter((i) => i.pqLock === lock).length,
      0,
    ),
    firstSeen: at(heights[0]),
    lastSeen: at(heights[heights.length - 1]),
    policy,
  };
}
