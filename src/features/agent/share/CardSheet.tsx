import type { EntityCard } from "@/domain";
import { AddressSheet } from "./AddressSheet";
import { BlockSheet } from "./BlockSheet";
import { TxSheet } from "./TxSheet";

export interface CardSheetProps {
  card: EntityCard;
}

/** The image of a card in Zeno's answer. */
export function CardSheet({ card }: CardSheetProps) {
  switch (card.kind) {
    case "transaction":
      return <TxSheet card={card} />;
    case "block":
      return <BlockSheet card={card} />;
    case "address":
      return <AddressSheet card={card} />;
  }
}
