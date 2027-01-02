import type { TxKind } from "./classify";
import { txKind, txKindLabel } from "./classify";
import { poolBalances, txPools, type PoolName } from "./pool";
import type { Transaction } from "./transaction";
import { ADDRESSES_NAMED, type TxAction } from "./tx-action";
import { txFlowPath } from "./tx-flow-path";

/**
 * The card the agent shows with an answer about one transaction, block or address. Built by the
 * server from the `/v1` body the answer was written from, so it holds figures, ids and the API's own
 * sentences, and nothing the model wrote.
 */

/** An answer about more things than this is a comparison or a search, and shows no card. */
export const MAX_CARDS_PER_ANSWER = 2;

/**
 * The `Accept` of a page that draws cards. A page that does not say so is sent none, and the model
 * is not told of one. An older agent ignores it, where a new body key would be refused.
 */
export const ACCEPTS_CARDS = "text/event-stream; cards=1";
export const acceptsCards = (accept: string | undefined): boolean =>
  /;\s*cards=1\b/.test(accept ?? "");

export interface CardAddress {
  address: string;
  /** Everything this address has on the side, over all its entries. */
  zat: number;
  entries: number;
  postQuantum: boolean;
}

/** One transparent side of a transaction. */
export interface CardSide {
  /** The true number of inputs or outputs, whatever part of them was read. */
  entries: number;
  /** Null when only part of the side was read: what follows is then not known. */
  whole: {
    totalZat: number;
    /** How many different addresses; the entries that name none are in `unnamed`. */
    addresses: number;
    /** Every one of them, largest first, or none when there are more than can be named. */
    named: CardAddress[];
    unnamed: { entries: number; zat: number };
  } | null;
}

/**
 * What a pool gained or lost: its own published balance, without the sign. `hidden` when value only
 * moved inside pools, which is encrypted; `not-carried` for Sprout, whose figures are public and not
 * in this index.
 */
export type CardPoolAmount = number | "hidden" | "not-carried";
export interface CardPool {
  pool: PoolName;
  zat: CardPoolAmount;
}
export interface CardPools {
  from: CardPool[];
  to: CardPool[];
  /** Used, with no side to put it on: a balance of zero, or Sprout beside another pool. */
  also: CardPool[];
}

export const TX_CARD_LABELS = [
  "COINBASE",
  "TRANSPARENT",
  "SHIELDING",
  "UNSHIELDING",
  "SHIELDED",
  "MIXED",
] as const;
export type TxCardLabel = (typeof TX_CARD_LABELS)[number];

export interface TxCard {
  v: 1;
  kind: "transaction";
  txid: string;
  txKind: TxKind;
  label: TxCardLabel;
  /** Null while it is in no block. */
  block: { height: number; timestamp: number } | null;
  /** When this was read. */
  asOf: number;
  /** Null for a coinbase, which pays none, and when it is not known. */
  feeZat: number | null;
  inputs: CardSide;
  outputs: CardSide;
  pools: CardPools;
  /**
   * What went in beyond what the card shows coming out and the fee: value a transaction took out of
   * circulation (ZIP 233), which `/v1` does not state. Null when a side, a pool or the fee is not
   * known, so nothing can be said to be left over.
   */
  restZat: number | null;
  /** What the chain does not record about it, in the API's words, and the label `/tx` gives that. */
  limit: string;
  limitLabel: TxAction["limitLabel"];
}

export const LIMIT_LABELS = ["NOT ON CHAIN", "ON CHAIN"] as const;

export const CARD_MINERS = ["transparent", "shielded", "unknown"] as const;

export interface BlockCard {
  v: 1;
  kind: "block";
  height: number;
  hash: string;
  timestamp: number;
  miner: { kind: (typeof CARD_MINERS)[number]; address: string | null };
  minerRewardZat: number | null;
  feesZat: number | null;
  txCount: number;
  /** By kind; the coinbase counts as transparent, as on the site and in the API. */
  contents: { transparent: number; mixed: number; shielded: number };
}

export const CARD_ADDRESS_KINDS = ["transparent", "post-quantum"] as const;
/** Why an address has no rank: the list does not hold it, or it could not be read. */
export const NO_RANK_REASONS = ["not-listed", "not-read"] as const;

export interface AddressCard {
  v: 1;
  kind: "address";
  addressKind: (typeof CARD_ADDRESS_KINDS)[number];
  address: string;
  balanceZat: number;
  totalReceivedZat: number;
  totalSentZat: number;
  /** Null when not computed yet, never when none. */
  txCount: number | null;
  rank: number | null;
  noRank: (typeof NO_RANK_REASONS)[number] | null;
  /** The block the ranking was counted at; the balance is newer. */
  rankHeight: number | null;
  firstSeen: number | null;
  /** The address also has a shielded receiver, whose payments are in none of these figures. */
  partial: boolean;
  asOf: number;
}

export type EntityCard = TxCard | BlockCard | AddressCard;

/** One key per subject: a block read by height and by hash is one block. */
export function cardKey(c: EntityCard): string {
  switch (c.kind) {
    case "transaction":
      return `tx ${c.txid}`;
    case "block":
      return `block ${c.hash}`;
    case "address":
      return `address ${c.address}`;
  }
}

/** A transparent side from its entries; `entries` is the true count, which the list may fall short of. */
export function cardSide(
  rows: readonly { address: string; valueZat: number; pqLock?: string }[],
  entries: number,
): CardSide {
  if (rows.length !== entries) return { entries, whole: null };
  const byAddress = new Map<string, CardAddress>();
  const unnamed = { entries: 0, zat: 0 };
  for (const r of rows) {
    if (r.address === "") {
      unnamed.entries += 1;
      unnamed.zat += r.valueZat;
      continue;
    }
    const seen = byAddress.get(r.address);
    if (seen === undefined) {
      byAddress.set(r.address, {
        address: r.address,
        zat: r.valueZat,
        entries: 1,
        postQuantum: r.pqLock !== undefined,
      });
    } else {
      seen.zat += r.valueZat;
      seen.entries += 1;
    }
  }
  const all = [...byAddress.values()].sort((a, b) => b.zat - a.zat);
  return {
    entries,
    whole: {
      totalZat: rows.reduce((sum, r) => sum + r.valueZat, 0),
      addresses: all.length,
      named: all.length <= ADDRESSES_NAMED ? all : [],
      unnamed,
    },
  };
}

/**
 * Each pool on the side its own balance puts it. Every row stands alone: no pool is netted against
 * another.
 */
export function cardPools(tx: Transaction): CardPools {
  const pools = txPools(tx);
  const balances = poolBalances(tx);
  const sproutAlone = pools.length === 1 && pools[0] === "sprout";
  // Pools that lost the fee and nothing more moved value inside, where its amount is encrypted. A
  // larger loss is public value that left them.
  const lost = -balances.reduce((sum, b) => sum + b.zat, 0);
  if (
    txKind(tx) === "shielded" &&
    !balances.some((b) => b.zat > 0) &&
    (sproutAlone || (!pools.includes("sprout") && lost === tx.feeZat))
  ) {
    const hidden = pools.map((pool): CardPool => ({ pool, zat: "hidden" }));
    return { from: hidden, to: hidden, also: [] };
  }
  const out: CardPools = { from: [], to: [], also: [] };
  for (const { pool, zat } of balances) {
    if (zat === 0) out.also.push({ pool, zat });
    else (zat < 0 ? out.from : out.to).push({ pool, zat: Math.abs(zat) });
  }
  if (pools.includes("sprout")) {
    const path = sproutAlone ? txFlowPath(tx) : null;
    const side = path?.from.includes("sprout")
      ? out.from
      : path?.to.includes("sprout")
        ? out.to
        : out.also;
    side.push({ pool: "sprout", zat: "not-carried" });
  }
  return out;
}

/** See `TxCard.restZat`. */
export function cardRest(
  tx: Transaction,
  { inputs, outputs, pools }: Pick<TxCard, "inputs" | "outputs" | "pools">,
): number | null {
  if (tx.isCoinbase || tx.feeZat === null || !inputs.whole || !outputs.whole) return null;
  // What moved inside is on both sides alike, and the pools' loss was the fee.
  if (pools.from.some((p) => p.zat === "hidden")) return 0;
  let rest = inputs.whole.totalZat - outputs.whole.totalZat - tx.feeZat;
  for (const [rows, sign] of [
    [pools.from, 1],
    [pools.to, -1],
    [pools.also, 0],
  ] as const) {
    for (const { zat } of rows) {
      if (typeof zat !== "number") return null;
      rest += sign * zat;
    }
  }
  return rest;
}

export const txCardLabel = (tx: Transaction): TxCardLabel => txKindLabel(tx) as TxCardLabel;
