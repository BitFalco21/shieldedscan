import { addressLabel, miningPoolOf, type AddressCard } from "@/domain";
import { ShareFrame } from "@/components/ShareFrame";
import { formatUtc, formatZec, shortHash } from "@/lib/format";
import {
  addressCaveat,
  cardAddress,
  cardTitle,
  firstSeenText,
  rankText,
  txCountText,
} from "../card-view";
import { SheetFigures } from "./SheetFigures";

export interface AddressSheetProps {
  card: AddressCard;
}

/** An address's image. A balance changes, so the time it was read stands beside the address. */
export function AddressSheet({ card }: AddressSheetProps) {
  const pool = miningPoolOf(card.address);
  const label = pool === null ? addressLabel(card.address) : null;
  const name = pool?.name ?? label?.name ?? null;
  return (
    <ShareFrame
      title={name ?? cardTitle(card)}
      sub={`${shortHash(card.address, 8)} · as of ${formatUtc(card.asOf)}`}
      note={addressCaveat(card)}
      page={cardAddress(card)}
    >
      {label?.flag !== undefined && (
        <p className="mb-3 rounded-sm border border-warn-edge bg-warn-wash px-3 py-2 text-[13px] text-ink">
          This address was flagged by <span className="text-warn">{label.flag.by}</span>:{" "}
          {label.flag.href.replace("https://", "")}
        </p>
      )}
      <SheetFigures
        figures={[
          { label: "BALANCE", value: formatZec(card.balanceZat), sub: rankText(card) },
          {
            label: "TOTAL RECEIVED",
            value: formatZec(card.totalReceivedZat),
            sub: firstSeenText(card),
          },
          { label: "TOTAL SENT", value: formatZec(card.totalSentZat), sub: txCountText(card) },
        ]}
      />
    </ShareFrame>
  );
}
