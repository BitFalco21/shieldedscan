import {
  blockFeesZat,
  cardKey,
  cardPools,
  cardRest,
  cardSide,
  MAX_CARDS_PER_ANSWER,
  parseEntityCard,
  txAction,
  txCardLabel,
  type CardPool,
  type EntityCard,
  type Transaction,
} from "@/domain";
import { capitalise, formatCount, shortHash } from "@/lib/format";
import type { V1Address, V1Block, V1TransactionDetail, V1TxIoSide } from "../../v1/dto";
import { ADDRESS_SUMMARY_PATH_RE, BLOCK_DETAIL_PATH_RE, TX_DETAIL_PATH_RE } from "./entities";

/**
 * The card a lookup's own read holds: one transaction, block or address, drawn from the body the
 * model has. Null for any other route, for a shielded address, which has no figure to show, and for
 * a body that is not what its route answers.
 */
export function attachedCard(path: string, body: unknown): EntityCard | null {
  if (typeof body !== "object" || body === null) return null;
  // Our own API's answer on a fixed route; the parser below refuses one of any other shape.
  try {
    const card = TX_DETAIL_PATH_RE.test(path)
      ? transactionCard(body as V1TransactionDetail)
      : BLOCK_DETAIL_PATH_RE.test(path)
        ? blockCard(body as V1Block)
        : ADDRESS_SUMMARY_PATH_RE.test(path)
          ? addressCard(body as V1Address)
          : null;
    return parseEntityCard(card);
  } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }
}

/** The transaction as the site's own functions read it, so a card and `/tx` cannot disagree. */
function transactionOf(t: V1TransactionDetail): Transaction {
  const side = (rows: readonly V1TxIoSide[]) =>
    rows.map((r) => ({
      address: r.address ?? "",
      valueZat: r.valueZat,
      ...(r.pqLock === null ? {} : { pqLock: r.pqLock }),
    }));
  return {
    txid: t.txid,
    blockHeight: t.blockHeight,
    blockHash: t.blockHash,
    timestamp: t.timestamp,
    isCoinbase: t.kind === "coinbase",
    version: t.version,
    sizeBytes: t.sizeBytes,
    lockTime: t.lockTime,
    expiryHeight: t.expiryHeight,
    rawHex: null,
    feeZat: t.feeZat,
    bindingSigValid: null,
    transparentInputs: side(t.transparentInputs),
    transparentOutputs: side(t.transparentOutputs),
    ...t.bundles,
  };
}

function transactionCard(t: V1TransactionDetail): unknown {
  const tx = transactionOf(t);
  const sides = {
    inputs: cardSide(tx.transparentInputs, t.transparentInputCount),
    outputs: cardSide(tx.transparentOutputs, t.transparentOutputCount),
    pools: cardPools(tx),
  };
  return {
    v: 1,
    kind: "transaction",
    txid: t.txid,
    txKind: t.kind,
    label: txCardLabel(tx),
    // Pending is a height of null; its timestamp is then zero, which is no date.
    block: t.blockHeight === null ? null : { height: t.blockHeight, timestamp: t.timestamp },
    asOf: t.asOf,
    feeZat: t.feeZat,
    ...sides,
    restZat: cardRest(tx, sides),
    limit: t.summary.notOnChain,
    limitLabel: txAction(tx).limitLabel,
  };
}

function blockCard(b: V1Block): unknown {
  return {
    v: 1,
    kind: "block",
    height: b.height,
    hash: b.hash,
    timestamp: b.timestamp,
    miner: { kind: b.minerKind, address: b.minerAddress },
    minerRewardZat: b.minerRewardZat,
    feesZat: blockFeesZat(b),
    txCount: b.txCount,
    contents: {
      transparent: b.contents.transparent,
      mixed: b.contents.mixed,
      shielded: b.contents.shielded,
    },
  };
}

function addressCard(a: V1Address): unknown {
  if (a.kind !== "transparent" && a.kind !== "post-quantum") return null;
  return {
    v: 1,
    kind: "address",
    addressKind: a.kind,
    address: a.address,
    balanceZat: a.balanceZat,
    totalReceivedZat: a.totalReceivedZat,
    totalSentZat: a.totalSentZat,
    txCount: a.txCount,
    rank: a.rank,
    noRank: a.rank !== null ? null : a.unknowns?.rank === "nonexistent" ? "not-listed" : "not-read",
    rankHeight: a.rankAsOfHeight,
    firstSeen: a.firstSeen?.timestamp ?? null,
    partial: a.kind === "post-quantum" && a.note !== undefined,
    asOf: a.asOf,
  };
}

const SAYS =
  "Always state the figure or fact the reader asked for and what matters about it. One to three sentences are enough when the card holds the rest, whose figures you do not go through; when the question asks for what is not on the card, answer it in full. Call it 'the card', never above or below.";

/** What is on a card, and what a question about it may still need said. */
function holds(c: EntityCard): string {
  switch (c.kind) {
    case "transaction": {
      const counted = (["inputs", "outputs"] as const).filter(
        (side) => c[side].whole === null || c[side].whole.named.length < c[side].whole.addresses,
      );
      const pools = [...c.pools.from, ...c.pools.to].some(
        (p: CardPool) => typeof p.zat === "number",
      );
      return `transaction ${shortHash(c.txid, 8)}: its type, ${c.block === null ? "that it is in no block yet" : "block and time"}, fee, transparent inputs and outputs${pools ? ", each pool's public balance" : ""} and what the chain does not record. ${counted.length === 0 ? "" : `It counts the ${counted.join(" and the ")} and does not name their addresses. `}Not on the card: any cross-chain swap, the size, single inputs and outputs.`;
    }
    case "block":
      return `block ${formatCount(c.height)}: its time, miner, the miner's reward, the fees its transactions paid and how many transactions of each kind, the coinbase counted as transparent. Not on the card: the transactions themselves, what of the new ZEC went to funding streams or lockboxes, the size.`;
    case "address":
      return `the ${capitalise(c.addressKind)} address ${shortHash(c.address, 6)}: its name here if it has one, balance, totals received and sent${c.txCount === null ? "" : ", transaction count"}${c.rank === null ? "" : ", rank"}${c.firstSeen === null ? "" : " and first use"}. Not on the card: its transactions.`;
  }
}

const note = (text: string): string => `<note source="card">\n${text}\n</note>`;

/**
 * What the model is told after a round of lookups, when the reader's page draws cards: of each card
 * the round added, or, when it looked up one subject too many, that the cards it was told of are gone.
 */
export function roundCardNote(
  earlier: readonly EntityCard[],
  now: readonly EntityCard[],
): string | null {
  const told = new Set(cardsToShow(earlier).map(cardKey));
  const shown = cardsToShow(now);
  if (shown.length === 0) {
    return told.size === 0
      ? null
      : note(
          "This answer now covers several transactions, blocks or addresses, so the reader sees no card with it, whatever an earlier note said. Write every figure the answer needs.",
        );
  }
  const added = shown.filter((c) => !told.has(cardKey(c)));
  return added.length === 0
    ? null
    : added
        .map((c) => note(`The reader sees a card with your answer for ${holds(c)} ${SAYS}`))
        .join("\n\n");
}

/** The cards an answer shows: each subject once, as last read, and none past the cap. */
export function cardsToShow(read: readonly EntityCard[]): EntityCard[] {
  const bySubject = new Map(read.map((c) => [cardKey(c), c]));
  return bySubject.size > MAX_CARDS_PER_ANSWER ? [] : [...bySubject.values()];
}
