import {
  cardKey,
  MAX_CARDS_PER_ANSWER,
  utcDayFromSeconds,
  type AddressCard,
  type CardSide,
  type EntityCard,
  type TxCard,
} from "@/domain";
import { capitalise, formatCount, formatUtc } from "@/lib/format";

/** An answer's cards with one more off the stream: deduped and capped here as on the server. */
export function withCard(cards: readonly EntityCard[], card: EntityCard): EntityCard[] {
  if (cards.some((c) => cardKey(c) === cardKey(card))) return [...cards];
  return [...cards, card].slice(0, MAX_CARDS_PER_ANSWER);
}

export function cardTitle(c: EntityCard): string {
  switch (c.kind) {
    case "transaction":
      return "Transaction";
    case "block":
      return `Block ${formatCount(c.height)}`;
    case "address":
      return `${capitalise(c.addressKind)} address`;
  }
}

/** The page that holds the rest of it. */
export function cardPage(c: EntityCard): { href: string; label: string } {
  switch (c.kind) {
    case "transaction":
      return { href: `/tx/${c.txid}`, label: "Open the transaction" };
    case "block":
      return { href: `/block/${c.height}`, label: "Open the block" };
    case "address":
      return { href: `/address/${c.address}`, label: "Open the address" };
  }
}

/** Only what the figures would be misread without. */
export function cardCaveat(c: EntityCard): string | null {
  if (c.kind !== "address") return null;
  const read = `Read ${formatUtc(c.asOf)}. Transparent addresses are public: anyone can see this balance and history.`;
  return c.partial
    ? `${read} This address can also be paid privately, which no figure here counts.`
    : read;
}

const counted = (n: number, one: string, many: string): string =>
  `${formatCount(n)} ${n === 1 ? one : many}`;

export const entriesText = (n: number, noun: "input" | "output"): string =>
  counted(n, noun, `${noun}s`);

/** What a side says of its addresses when it names none of them. */
export function sideText(side: CardSide, noun: "input" | "output"): string {
  const entries = entriesText(side.entries, noun);
  return side.whole === null || side.whole.addresses === 0
    ? entries
    : `${entries}, ${counted(side.whole.addresses, "address", "addresses")}`;
}

/** The fee, or why there is no figure: a coinbase pays none, any other is not known. */
export const feeWords = (c: TxCard): string | null =>
  c.feeZat !== null ? null : c.txKind === "coinbase" ? "no fee" : "fee unknown";

/** Its place on the list of transparent addresses, always with the block it was counted at. */
export function rankText(c: AddressCard): string | null {
  const at = c.rankHeight === null ? "" : ` at block ${formatCount(c.rankHeight)}`;
  if (c.rank !== null) return `rank ${formatCount(c.rank)} of transparent addresses${at}`;
  // An address that holds nothing is on no list, which its balance already says.
  if (c.balanceZat === 0) return null;
  return c.noRank === "not-listed" ? `not on the rich list${at}` : "rank not read";
}

export const firstSeenText = (c: AddressCard): string | null =>
  c.firstSeen === null ? null : `first seen ${utcDayFromSeconds(c.firstSeen)}`;

export const txCountText = (c: AddressCard): string | null =>
  c.txCount === null ? null : counted(c.txCount, "transaction", "transactions");
