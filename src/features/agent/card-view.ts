import {
  cardKey,
  MAX_CARDS_PER_ANSWER,
  utcDayFromSeconds,
  type AddressCard,
  type CardSide,
  type EntityCard,
  type TxCard,
} from "@/domain";
import type { PrivacyVariant } from "@/components/PrivacyShield";
import { capitalise, formatCount, formatUtc } from "@/lib/format";
import { siteLabel } from "@/lib/site";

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
  return `Read ${formatUtc(c.asOf)}. ${addressCaveat(c)}`;
}

/** The same without the time, for an image that has it beside the address. */
export function addressCaveat(c: AddressCard): string {
  const open = "Transparent addresses are public: anyone can see this balance and history.";
  return c.partial
    ? `${open} This address can also be paid privately, which no figure here counts.`
    : open;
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

/** What a transaction's empty side is: our gap only where Sprout's amount is the missing one. */
const unshown = (c: TxCard): string =>
  c.pools.also.some((p) => p.zat === "not-carried") ? "Not in our index" : "Not shown here";

/** The words that stand where a transaction has nothing to show going in, or null where it has. */
export function emptyFrom(c: TxCard): string | null {
  if (c.txKind === "coinbase") return "New coins and the block’s fees";
  return c.inputs.entries + c.pools.from.length === 0 ? unshown(c) : null;
}

/** The same for what came out. */
export function emptyTo(c: TxCard): string | null {
  if (c.outputs.entries + c.pools.to.length > 0) return null;
  return c.restZat === 0 ? "Nothing but the fee" : unshown(c);
}

/** A block's transactions by kind, the most private first. */
export const BLOCK_KINDS: readonly { variant: PrivacyVariant; label: string }[] = [
  { variant: "shielded", label: "fully shielded" },
  { variant: "mixed", label: "mixed" },
  { variant: "transparent", label: "transparent" },
];

/** An image is kept for good, and a transaction in no block yet may never be in one. */
export const hasSheet = (c: EntityCard): boolean => c.kind !== "transaction" || c.block !== null;

/** Where an image sends its reader: a block's own page, or the site, where the id is searched. */
export const cardAddress = (c: EntityCard): string =>
  `${siteLabel}${c.kind === "block" ? cardPage(c).href : ""}`;

/** The start of the file's name for a card. */
export function cardFile(c: EntityCard): string {
  switch (c.kind) {
    case "transaction":
      return `tx-${c.txid.slice(0, 10)}`;
    case "block":
      return `block-${c.height}`;
    case "address":
      return `address-${c.address.slice(0, 10)}`;
  }
}
