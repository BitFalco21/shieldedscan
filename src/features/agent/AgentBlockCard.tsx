import type { BlockCard } from "@/domain";
import { AddressLink } from "@/components/AddressLink";
import { PrivacyShield, type PrivacyVariant } from "@/components/PrivacyShield";
import { Redacted } from "@/components/Redacted";
import { formatCount, formatUtc, formatZec } from "@/lib/format";
import { CardFigures } from "./CardFigures";

export interface AgentBlockCardProps {
  card: BlockCard;
}

/** Up to this many transactions, each is a shield; past it the counts alone are read. */
const SHIELDS_SHOWN = 24;

const KINDS: readonly { variant: PrivacyVariant; label: string }[] = [
  { variant: "shielded", label: "fully shielded" },
  { variant: "mixed", label: "mixed" },
  { variant: "transparent", label: "transparent" },
];

function Miner({ miner }: Pick<BlockCard, "miner">) {
  if (miner.address !== null)
    return <AddressLink address={miner.address} edge={5} copyable asMiner newTab />;
  return miner.kind === "shielded" ? (
    <Redacted
      className="text-xs"
      label="miner shielded — the block reward was paid to a shielded address"
    />
  ) : (
    <span className="font-normal text-ink-faint">names no address</span>
  );
}

const amount = (zat: number | null) =>
  zat === null ? (
    <span className="font-normal text-ink-faint">not known</span>
  ) : (
    <span className="whitespace-nowrap">{formatZec(zat)}</span>
  );

/** Who mined a block, what it paid, and its transactions by kind. */
export function AgentBlockCard({ card }: AgentBlockCardProps) {
  const each = card.txCount <= SHIELDS_SHOWN;
  return (
    <>
      <CardFigures
        figures={[
          { label: "MINED BY", value: <Miner miner={card.miner} /> },
          { label: "MINER’S REWARD", value: amount(card.minerRewardZat) },
          { label: "FEES PAID", value: amount(card.feesZat) },
        ]}
      />
      <div className="mt-3 rounded-md border border-edge-faint px-3 py-2.5">
        <p className="microlabel">
          {`${formatCount(card.txCount)} transaction${card.txCount === 1 ? "" : "s"}`}
        </p>
        <ul className="mt-2 flex flex-wrap gap-x-6 gap-y-2 text-xs text-ink-dim">
          {KINDS.filter(({ variant }) => card.contents[variant] > 0).map(({ variant, label }) => {
            const n = card.contents[variant];
            return (
              <li key={variant} className="flex gap-2">
                <span aria-hidden className="mt-px flex max-w-36 shrink-0 flex-wrap gap-1">
                  {Array.from({ length: each ? n : 1 }, (_, i) => (
                    <PrivacyShield key={i} variant={variant} />
                  ))}
                </span>
                <span>
                  {`${formatCount(n)} ${label}`}
                  {variant === "transparent" && ", the coinbase included"}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
      <p className="mt-3 text-xs">
        <span className="text-ink-faint">time </span>
        <span className="whitespace-nowrap text-ink-bright">{formatUtc(card.timestamp)}</span>
      </p>
    </>
  );
}
