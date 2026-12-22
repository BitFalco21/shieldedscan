import { classifySearchQuery } from "@/domain";
import { getDataSource } from "@/data";
import { TxCard, TX_CARD_SIZE } from "@/features/og/tx-card";
import { txCardFacts } from "@/features/og/tx-card-facts";
import { siteCardFacts } from "@/features/og/site-card-facts";
import { cardResponse } from "@/features/og/card-response";

/**
 * The share card for one transaction.
 *
 * Next's file convention: this route emits `og:image`, `twitter:image` and their dimensions,
 * absolute against `metadataBase`, and overrides the site-wide `/og.png` for transaction URLs.
 *
 * Cost: each distinct txid is one data read plus a satori render; a CDN answers later scrapes
 * (`cardSeconds`).
 */
export const alt = "shieldedscan transaction summary";
export const size = TX_CARD_SIZE;
export const contentType = "image/png";

const DAY = 86_400;
/** Deeper than any reorganisation this explorer has seen: the block, and so the card, is final. */
const FINAL_DEPTH = 100;

/** A final transaction's card never changes; any other may change with the next block. */
const cardSeconds = (depth: number | null): number =>
  depth !== null && depth >= FINAL_DEPTH ? DAY : 300;

const nowSeconds = (): number => Math.floor(Date.now() / 1000);

export default async function Image({ params }: { params: Promise<{ txid: string }> }) {
  const { txid } = await params;

  // The shape check comes first, so a malformed id never reaches a data read. It uses
  // `classifySearchQuery` rather than a local regex, keeping one definition of a txid.
  // A well-formed but absent id renders the site card rather than a broken image.
  const query = classifySearchQuery(txid);
  const data = getDataSource();
  const tx = query.type === "hash64" ? await data.getTransaction(query.hash) : null;

  if (!tx) {
    return cardResponse(<TxCard facts={siteCardFacts()} />, size, { freshSeconds: 60 });
  }

  // Daily closes, never the live price: the image is permanent once scraped, so a figure is
  // valued at its own day's close, printed beside it. The map is memoised per instance, and
  // testnet returns `{}`, so the card prints coin only.
  const [dailyUsd, chain] = await Promise.all([data.getDailyPriceMap(), data.getChainInfo()]);

  return cardResponse(
    <TxCard
      facts={txCardFacts(tx, {
        dailyUsd,
        currentUsd: chain.priceUsd,
        nowSeconds: nowSeconds(),
      })}
    />,
    size,
    { freshSeconds: cardSeconds(tx.blockHeight === null ? null : chain.height - tx.blockHeight) },
  );
}
