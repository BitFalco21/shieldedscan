import type { CardPool, CardSide, TxCard } from "@/domain";
import { PrivacyShield } from "@/components/PrivacyShield";
import { ShareFrame } from "@/components/ShareFrame";
import { capitalise, formatCount, formatUtc, formatZec, shortHash } from "@/lib/format";
import { cardAddress, emptyFrom, emptyTo, feeWords, sideText } from "../card-view";
import { Hatch } from "./Hatch";
import { txTitle } from "./sheet-view";

export interface TxSheetProps {
  card: TxCard;
}

const AMOUNT = "mt-2 text-[16px] font-bold whitespace-nowrap";

function TransparentBox({ side, noun }: { side: CardSide; noun: "input" | "output" }) {
  return (
    <div className="rounded-md border border-edge px-4 py-3">
      <p className="microlabel flex items-center gap-2 text-ink-dim">
        <PrivacyShield variant="transparent" />
        transparent
      </p>
      {side.whole === null ? (
        <p className="mt-2 text-[13px] text-ink-faint">total not added up</p>
      ) : (
        <p className={`${AMOUNT} text-ink-bright`}>{formatZec(side.whole.totalZat)}</p>
      )}
      <p className="mt-1 text-[13px] text-ink-dim">{sideText(side, noun)}</p>
    </div>
  );
}

/** A pool's published balance, or why there is no figure. */
const poolAmount = (zat: CardPool["zat"]) =>
  zat === "hidden"
    ? "amount encrypted"
    : zat === "not-carried"
      ? "amount not in our index"
      : formatZec(zat);

function PoolBox({ pool, zat }: CardPool) {
  return (
    <div className="relative">
      <Hatch />
      <div className="relative rounded-md border border-dashed border-edge-strong px-4 py-3">
        <p className="microlabel flex items-center gap-2 text-green">
          <PrivacyShield variant="shielded" />
          {`${pool} pool`}
        </p>
        <p className={`${AMOUNT} text-green`}>{poolAmount(zat)}</p>
      </div>
    </div>
  );
}

const Words = ({ children }: { children: string }) => (
  <p className="rounded-md border border-edge-faint px-4 py-3 text-[13px] text-ink-dim">
    {children}
  </p>
);

/** A transaction's image: what went in, what came out, and what the chain does not say. */
export function TxSheet({ card }: TxSheetProps) {
  const { inputs, outputs, pools, block } = card;
  const from = emptyFrom(card);
  const to = emptyTo(card);
  const also = pools.also.map(
    (p) =>
      `${capitalise(p.pool)} pool also used, ${p.zat === "not-carried" ? "amount not in our index" : "its balance unchanged"}.`,
  );
  const fee = feeWords(card) ?? `fee ${formatZec(card.feeZat!)}`;
  return (
    <ShareFrame
      title={txTitle(card)}
      sub={block === null ? "" : `${formatUtc(block.timestamp)} · ${fee}`}
      note={`Block ${block === null ? "" : formatCount(block.height)} · tx ${shortHash(card.txid, 10)}`}
      page={cardAddress(card)}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_34px_minmax(0,1fr)] items-center">
        <div className="space-y-2">
          {from !== null && <Words>{from}</Words>}
          {inputs.entries > 0 && <TransparentBox side={inputs} noun="input" />}
          {pools.from.map((p) => (
            <PoolBox key={p.pool} {...p} />
          ))}
        </div>
        <p className="text-center text-[22px] text-green">→</p>
        <div className="space-y-2">
          {to !== null && <Words>{to}</Words>}
          {outputs.entries > 0 && <TransparentBox side={outputs} noun="output" />}
          {pools.to.map((p) => (
            <PoolBox key={p.pool} {...p} />
          ))}
        </div>
      </div>
      <p className="mt-3 text-[13px] text-ink">
        <span className="text-ink-faint">{card.limitLabel.toLowerCase()}: </span>
        {card.limit}
      </p>
      {card.restZat !== null && card.restZat > 0 && (
        <p className="mt-1 text-[13px] text-ink">
          <span className="text-ink-faint">not shown: </span>
          {`${formatZec(card.restZat)} went in beyond what came out and the fee.`}
        </p>
      )}
      {also.length > 0 && <p className="mt-1 text-[13px] text-ink-dim">{also.join(" ")}</p>}
    </ShareFrame>
  );
}
