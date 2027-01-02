import type { EntityCard } from "@/domain";
import { Badge } from "@/components/Badge";
import { NEW_TAB } from "@/components/HashLink";
import { ImageActions } from "@/components/ImageActions";
import Link from "@/components/Link";
import { PrivacyShield } from "@/components/PrivacyShield";
import { AgentAddressCard } from "./AgentAddressCard";
import { AgentBlockCard } from "./AgentBlockCard";
import { AgentTxCard } from "./AgentTxCard";
import { cardCaveat, cardFile, cardPage, cardTitle, hasSheet } from "./card-view";

export interface AgentCardProps {
  card: EntityCard;
}

function Body({ card }: AgentCardProps) {
  switch (card.kind) {
    case "transaction":
      return <AgentTxCard card={card} />;
    case "block":
      return <AgentBlockCard card={card} />;
    case "address":
      return <AgentAddressCard card={card} />;
  }
}

/**
 * The transaction, block or address an answer is about, as the site shows it. Every figure comes
 * from the `card` event, read by the server with the answer, and none from the model.
 */
export function AgentCard({ card }: AgentCardProps) {
  const title = cardTitle(card);
  const caveat = cardCaveat(card);
  const page = cardPage(card);
  return (
    <figure
      aria-label={title}
      className="@container mt-4 rounded-md border border-edge bg-panel text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-edge-faint px-3 py-2 @lg:px-4">
        <p className="font-bold text-ink-bright">{title}</p>
        {card.kind === "transaction" && (
          <Badge
            tone="outline"
            icon={
              <PrivacyShield variant={card.txKind === "coinbase" ? "transparent" : card.txKind} />
            }
          >
            {card.label}
          </Badge>
        )}
      </div>
      <div className="px-3 py-3 @lg:px-4">
        <Body card={card} />
      </div>
      <figcaption className="border-t border-edge-faint px-3 py-2 text-xs leading-relaxed text-ink-faint @lg:px-4">
        {caveat !== null && <span className="mb-1 block">{caveat}</span>}
        {hasSheet(card) && (
          <span className="mt-1 mr-4 mb-1 block @lg:inline-block">
            <ImageActions
              name={`shieldedscan-${cardFile(card)}`}
              frame={async () => {
                const { CardSheet } = await import("./share/CardSheet");
                return <CardSheet card={card} />;
              }}
            />
          </span>
        )}
        <Link href={page.href} {...NEW_TAB} className="text-green hover:underline">
          <span aria-hidden>↗ </span>
          {page.label}
        </Link>
      </figcaption>
    </figure>
  );
}
