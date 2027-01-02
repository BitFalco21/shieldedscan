import { addressLabel, miningPoolOf, type AddressCard } from "@/domain";
import { AddressLabelMark } from "@/components/AddressLabelMark";
import { AddressNotes } from "@/components/AddressNotes";
import { CopyButton } from "@/components/CopyButton";
import { MiningPoolMark } from "@/components/MiningPoolMark";
import { formatZec } from "@/lib/format";
import { CardFigures } from "./CardFigures";
import { firstSeenText, rankText, txCountText } from "./card-view";

export interface AgentAddressCardProps {
  card: AddressCard;
}

/** The name its own page gives it; a mining pool's applies there and on a block's payout only. */
function Name({ address }: Pick<AddressCard, "address">) {
  const miningPool = miningPoolOf(address);
  if (miningPool !== null)
    return (
      <AddressNotes name={miningPool.name} mark={<MiningPoolMark miningPool={miningPool} />} />
    );
  const label = addressLabel(address);
  return label === null ? null : (
    <AddressNotes name={label.name} mark={<AddressLabelMark label={label} />} flag={label.flag} />
  );
}

/** A public address: its name, its balance and what went through it. */
export function AgentAddressCard({ card }: AgentAddressCardProps) {
  const figure = (zat: number) => <span className="whitespace-nowrap">{formatZec(zat)}</span>;
  return (
    <>
      <div className="mb-3 space-y-2">
        <Name address={card.address} />
        <p className="break-all text-ink">
          {card.address}
          <CopyButton value={card.address} label="address" />
        </p>
      </div>
      <CardFigures
        figures={[
          { label: "BALANCE", value: figure(card.balanceZat), sub: rankText(card) },
          {
            label: "TOTAL RECEIVED",
            value: figure(card.totalReceivedZat),
            sub: firstSeenText(card),
          },
          { label: "TOTAL SENT", value: figure(card.totalSentZat), sub: txCountText(card) },
        ]}
      />
    </>
  );
}
