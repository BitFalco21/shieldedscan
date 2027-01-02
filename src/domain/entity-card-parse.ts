import {
  CARD_ADDRESS_KINDS,
  CARD_MINERS,
  LIMIT_LABELS,
  NO_RANK_REASONS,
  TX_CARD_LABELS,
  type AddressCard,
  type BlockCard,
  type CardPool,
  type CardSide,
  type EntityCard,
  type TxCard,
} from "./entity-card";
import { POOL_NAMES } from "./pool";
import { ADDRESSES_NAMED } from "./tx-action";
import {
  among,
  count,
  distinct,
  flag,
  list,
  Malformed,
  must,
  obj,
  orNull,
  seconds,
  type Json,
} from "./wire-read";

/**
 * A card off the wire, or null for anything that is not exactly one: dropped whole, as
 * `parseShownTable` does. The server passes what it builds through this too, so a body it misread
 * shows no card instead of a wrong one.
 */
export function parseEntityCard(raw: unknown): EntityCard | null {
  try {
    const c = obj(raw);
    if (c.v !== 1) return null;
    switch (c.kind) {
      case "transaction":
        return transaction(c);
      case "block":
        return block(c);
      case "address":
        return address(c);
      default:
        return null;
    }
  } catch (error) {
    if (error instanceof Malformed) return null;
    throw error;
  }
}

const TX_KINDS = ["transparent", "shielded", "mixed", "coinbase"] as const;
const MAX_SENTENCE = 600;

const hash = (v: unknown): string => {
  must(typeof v === "string" && /^[0-9a-f]{64}$/.test(v));
  return v as string;
};
const sentence = (v: unknown): string => {
  must(typeof v === "string" && v !== "" && v.length <= MAX_SENTENCE);
  return v as string;
};
/** Letters and digits only: it becomes part of a link. */
const addressText = (v: unknown): string => {
  must(typeof v === "string" && /^[0-9A-Za-z]{20,600}$/.test(v));
  return v as string;
};
/** A date on the card is a real one: never the zero a pending transaction carries. */
const moment = (v: unknown): number => {
  must(seconds(v) > 0);
  return v as number;
};

function side(v: unknown): CardSide {
  const s = obj(v);
  const entries = count(s.entries);
  const whole = orNull(s.whole, (w) => {
    const x = obj(w);
    const named = list(x.named).map((row) => {
      const a = obj(row);
      return {
        address: addressText(a.address),
        zat: count(a.zat),
        entries: count(a.entries),
        postQuantum: flag(a.postQuantum),
      };
    });
    distinct(named.map((a) => a.address));
    const unnamed = { entries: count(obj(x.unnamed).entries), zat: count(obj(x.unnamed).zat) };
    const addresses = count(x.addresses);
    const totalZat = count(x.totalZat);
    must(named.length === (addresses <= ADDRESSES_NAMED ? addresses : 0));
    if (named.length === addresses) {
      // Every row is there, so they are the side: no entry and no zatoshi besides.
      must(named.reduce((n, a) => n + a.entries, unnamed.entries) === entries);
      must(named.reduce((n, a) => n + a.zat, unnamed.zat) === totalZat);
    }
    return { totalZat, addresses, named, unnamed };
  });
  return { entries, whole };
}

const poolRow = (v: unknown): CardPool => {
  const p = obj(v);
  return {
    pool: among(POOL_NAMES, p.pool),
    zat: p.zat === "hidden" || p.zat === "not-carried" ? p.zat : count(p.zat),
  };
};
const poolRows = (v: unknown): CardPool[] => {
  const rows = list(v).map(poolRow);
  distinct(rows.map((r) => r.pool));
  return rows;
};

function transaction(c: Json): TxCard {
  const pools = obj(c.pools);
  return {
    v: 1,
    kind: "transaction",
    txid: hash(c.txid),
    txKind: among(TX_KINDS, c.txKind),
    label: among(TX_CARD_LABELS, c.label),
    block: orNull(c.block, (b) => ({
      height: count(obj(b).height),
      timestamp: moment(obj(b).timestamp),
    })),
    asOf: moment(c.asOf),
    feeZat: orNull(c.feeZat, count),
    inputs: side(c.inputs),
    outputs: side(c.outputs),
    pools: {
      from: poolRows(pools.from),
      to: poolRows(pools.to),
      also: poolRows(pools.also),
    },
    restZat: orNull(c.restZat, count),
    limit: sentence(c.limit),
    limitLabel: among(LIMIT_LABELS, c.limitLabel),
  };
}

function block(c: Json): BlockCard {
  const miner = obj(c.miner);
  const kind = among(CARD_MINERS, miner.kind);
  const payee = orNull(miner.address, addressText);
  must((kind === "transparent") === (payee !== null));
  const mix = obj(c.contents);
  const contents = {
    transparent: count(mix.transparent),
    mixed: count(mix.mixed),
    shielded: count(mix.shielded),
  };
  const txCount = count(c.txCount);
  // Every transaction is of one kind, and the coinbase is there and counts as transparent.
  must(contents.transparent >= 1);
  must(contents.transparent + contents.mixed + contents.shielded === txCount);
  return {
    v: 1,
    kind: "block",
    height: count(c.height),
    hash: hash(c.hash),
    timestamp: moment(c.timestamp),
    miner: { kind, address: payee },
    minerRewardZat: orNull(c.minerRewardZat, count),
    feesZat: orNull(c.feesZat, count),
    txCount,
    contents,
  };
}

function address(c: Json): AddressCard {
  const rank = orNull(c.rank, count);
  const noRank = orNull(c.noRank, (v) => among(NO_RANK_REASONS, v));
  must((rank === null) === (noRank !== null));
  const rankHeight = orNull(c.rankHeight, count);
  // A rank without its block would read as the newest one's.
  must(rank === null || rankHeight !== null);
  return {
    v: 1,
    kind: "address",
    addressKind: among(CARD_ADDRESS_KINDS, c.addressKind),
    address: addressText(c.address),
    balanceZat: count(c.balanceZat),
    totalReceivedZat: count(c.totalReceivedZat),
    totalSentZat: count(c.totalSentZat),
    txCount: orNull(c.txCount, count),
    rank,
    noRank,
    rankHeight,
    firstSeen: orNull(c.firstSeen, moment),
    partial: flag(c.partial),
    asOf: moment(c.asOf),
  };
}
