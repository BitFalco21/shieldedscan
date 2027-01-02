import { addressLabel, miningPoolOf, type BlockCard } from "@/domain";
import { PrivacyShield } from "@/components/PrivacyShield";
import { ShareFrame } from "@/components/ShareFrame";
import { formatCount, formatUtc, formatZec, shortHash } from "@/lib/format";
import { BLOCK_KINDS, cardAddress, cardTitle } from "../card-view";
import { SheetFigures } from "./SheetFigures";

export interface BlockSheetProps {
  card: BlockCard;
}

function minerName({ kind, address }: BlockCard["miner"]): string {
  if (address === null) return kind === "shielded" ? "a shielded address" : "names no address";
  return miningPoolOf(address)?.name ?? addressLabel(address)?.name ?? shortHash(address, 6);
}

const amount = (zat: number | null) => (zat === null ? "not known" : formatZec(zat));

/** A block's image: who mined it, what it paid, and its transactions by kind. */
export function BlockSheet({ card }: BlockSheetProps) {
  return (
    <ShareFrame
      title={cardTitle(card)}
      sub={`Mined ${formatUtc(card.timestamp)} · ${formatCount(card.txCount)} transaction${card.txCount === 1 ? "" : "s"}`}
      note={`Hash ending ${card.hash.slice(-12)}.`}
      page={cardAddress(card)}
    >
      <SheetFigures
        figures={[
          { label: "MINED BY", value: minerName(card.miner) },
          { label: "MINER’S REWARD", value: amount(card.minerRewardZat) },
          { label: "FEES PAID", value: amount(card.feesZat) },
        ]}
      />
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-ink-dim">
        {BLOCK_KINDS.filter(({ variant }) => card.contents[variant] > 0).map(
          ({ variant, label }) => (
            <span key={variant} className="flex items-center gap-2">
              <PrivacyShield variant={variant} />
              {`${formatCount(card.contents[variant])} ${label}`}
              {variant === "transparent" && ", the coinbase included"}
            </span>
          ),
        )}
      </div>
    </ShareFrame>
  );
}
