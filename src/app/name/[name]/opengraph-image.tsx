import { parseZnsName } from "@/domain";
import { getDataSource } from "@/data";
import { NameCard, NAME_CARD_SIZE } from "@/features/og/name-card";
import { nameCardFacts } from "@/features/og/name-card-facts";
import { siteCardFacts } from "@/features/og/site-card-facts";
import { TxCard } from "@/features/og/tx-card";
import { cardResponse } from "@/features/og/card-response";
import { isTestnet } from "@/lib/network";
import { nullIfTransient } from "@/lib/transient-upstream";

/**
 * The share card for one Zcash name — what a campaign post linking `/name/zenith` previews as.
 *
 * Shared for five minutes and never served stale, because a name can move and a card naming the
 * address it moved away from is the one thing it must not keep saying; past that, scrapers cache on
 * their side.
 * Anything without an address to state — a released name, a withheld registry, a name nobody
 * registered, testnet — previews as the site, never as a broken image or a guess.
 */
export const alt = "shieldedscan Zcash name";
export const size = NAME_CARD_SIZE;
export const contentType = "image/png";
/** Next would otherwise answer the first scrape after a quiet spell with an old lookup. */
export const fetchCache = "force-no-store";

/** Five minutes, for the name's own card and for the site's. */
const CACHE = { freshSeconds: 300 };

export default async function Image({ params }: { params: Promise<{ name: string }> }) {
  const name = parseZnsName(decodeURIComponent((await params).name));
  const lookup =
    name === null || isTestnet
      ? null
      : await nullIfTransient(() => getDataSource().getZnsName(name));
  const facts = lookup === null ? null : nameCardFacts(lookup);
  if (facts === null) {
    const site = { ...siteCardFacts(), stamp: "ZCASH NAME" };
    return cardResponse(<TxCard facts={site} />, size, CACHE);
  }
  return cardResponse(<NameCard facts={facts} />, size, CACHE);
}
