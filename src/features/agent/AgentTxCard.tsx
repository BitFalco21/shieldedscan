import type { CardPool, CardSide, TxCard } from "@/domain";
import { AddressLink } from "@/components/AddressLink";
import { AmountZec } from "@/components/AmountZec";
import { Badge } from "@/components/Badge";
import { HashLink, NEW_TAB } from "@/components/HashLink";
import Link from "@/components/Link";
import { PrivacyShield } from "@/components/PrivacyShield";
import { Redacted } from "@/components/Redacted";
import { capitalise, formatCount, formatUtc, formatZec } from "@/lib/format";
import { entriesText, feeWords, sideText } from "./card-view";

export interface AgentTxCardProps {
  card: TxCard;
}

const ROW = "flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1.5";
const BOX = "rounded-md border border-edge-faint px-3 py-2";

/** The transparent entries of one side: each address with its sum, or the count when they are many. */
function TransparentBox({ side, noun }: { side: CardSide; noun: "input" | "output" }) {
  const { whole } = side;
  const rows = whole === null ? 0 : whole.named.length + Number(whole.unnamed.entries > 0);
  const listed = whole !== null && whole.named.length === whole.addresses && whole.addresses > 0;
  return (
    <div className={BOX}>
      <p className="microlabel">{`${noun}s — transparent`}</p>
      <ul className="mt-1">
        {listed ? (
          <>
            {whole.named.map((a) => (
              <li key={a.address} className={ROW}>
                <span className="inline-flex min-w-0 items-center gap-2">
                  <AddressLink address={a.address} edge={5} copyable newTab />
                  {a.postQuantum && (
                    <Badge tone="bright" title="A post-quantum transparent address (ZIP 273)">
                      PQ
                    </Badge>
                  )}
                </span>
                <span className="ml-auto text-right">
                  <span className="whitespace-nowrap">
                    <AmountZec zat={a.zat} />
                  </span>
                  {a.entries > 1 && (
                    <span className="block text-xs text-ink-faint">
                      {entriesText(a.entries, noun)}
                    </span>
                  )}
                </span>
              </li>
            ))}
            {whole.unnamed.entries > 0 && (
              <li className={ROW}>
                <span className="text-ink-dim">
                  {entriesText(whole.unnamed.entries, noun)} with no address
                </span>
                <span className="ml-auto whitespace-nowrap">
                  <AmountZec zat={whole.unnamed.zat} />
                </span>
              </li>
            )}
          </>
        ) : (
          <li className={ROW}>
            <span className="text-ink-dim">{sideText(side, noun)}</span>
            {whole === null ? (
              <span className="text-xs text-ink-faint">too many to add up here</span>
            ) : (
              <span className="ml-auto whitespace-nowrap">
                <AmountZec zat={whole.totalZat} />
              </span>
            )}
          </li>
        )}
        {listed && rows > 1 && (
          <li className={`${ROW} border-t border-edge-faint`}>
            <span className="microlabel">total</span>
            <span className="ml-auto whitespace-nowrap">
              <AmountZec zat={whole.totalZat} />
            </span>
          </li>
        )}
      </ul>
    </div>
  );
}

/** A pool's published balance; the Veil where value only moved inside; words where we have none. */
function PoolAmount({ zat }: Pick<CardPool, "zat">) {
  if (zat === "hidden") return <Redacted className="text-xs" />;
  if (zat === "not-carried")
    return <span className="text-xs text-ink-faint">amount not in our index</span>;
  return <AmountZec zat={zat} />;
}

function PoolBox({ pools, doing }: { pools: readonly CardPool[]; doing: string }) {
  return (
    <div className="veil px-3 py-2">
      <p className="microlabel flex items-center gap-2 text-green">
        <PrivacyShield variant="shielded" />
        {`shielded — ${doing}`}
      </p>
      <ul className="mt-1">
        {pools.map((p) => (
          <li key={p.pool} className={ROW}>
            <span className="whitespace-nowrap text-ink">{capitalise(p.pool)} pool</span>
            <span className="ml-auto whitespace-nowrap">
              <PoolAmount zat={p.zat} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const Words = ({ children }: { children: string }) => (
  <p className={`${BOX} text-ink-dim`}>{children}</p>
);

/**
 * What a transaction took in and what it paid out. Each pool stands on the side its own published
 * balance puts it, and no output is called the payment: which one is change is not on the chain.
 */
export function AgentTxCard({ card }: AgentTxCardProps) {
  const { inputs, outputs, pools, block } = card;
  const fee = feeWords(card);
  // An empty side is our gap only where Sprout's amount is the missing one.
  const unshown = pools.also.some((p) => p.zat === "not-carried")
    ? "Not in our index"
    : "Not shown on this card";
  return (
    <>
      <p className="mb-3">
        <HashLink
          value={card.txid}
          href={`/tx/${card.txid}`}
          edge={10}
          copyable
          copyLabel="transaction ID"
          newTab
        />
      </p>
      <div className="flex flex-col gap-2 @2xl:flex-row @2xl:items-center">
        <div className="min-w-0 space-y-2 @2xl:flex-1">
          {card.txKind === "coinbase" && <Words>New coins and the block’s fees</Words>}
          {inputs.entries > 0 && <TransparentBox side={inputs} noun="input" />}
          {pools.from.length > 0 && <PoolBox pools={pools.from} doing="spending" />}
          {card.txKind !== "coinbase" && inputs.entries + pools.from.length === 0 && (
            <Words>{unshown}</Words>
          )}
        </div>
        <div className="flex items-center justify-center gap-3 @2xl:w-28 @2xl:flex-none @2xl:flex-col @2xl:gap-1">
          <span aria-hidden className="rotate-90 text-xl text-green @2xl:rotate-0">
            ⇒
          </span>
          <span className="text-center text-xs text-ink-faint">
            {card.feeZat === null ? (
              fee
            ) : (
              <>
                fee <span className="whitespace-nowrap">{formatZec(card.feeZat)}</span>
              </>
            )}
          </span>
        </div>
        <div className="min-w-0 space-y-2 @2xl:flex-1">
          {outputs.entries > 0 && <TransparentBox side={outputs} noun="output" />}
          {pools.to.length > 0 && <PoolBox pools={pools.to} doing="receiving" />}
          {outputs.entries + pools.to.length === 0 && (
            <Words>{card.restZat === 0 ? "Nothing but the fee" : unshown}</Words>
          )}
        </div>
      </div>
      <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-1.5 text-xs">
        <div className="flex gap-2">
          <dt className="text-ink-faint">block</dt>
          <dd className="text-ink-bright">
            {block === null ? (
              <>
                in none yet, read <span className="whitespace-nowrap">{formatUtc(card.asOf)}</span>
              </>
            ) : (
              <Link
                href={`/block/${block.height}`}
                {...NEW_TAB}
                className="text-green tabular-nums hover:underline"
              >
                {formatCount(block.height)}
              </Link>
            )}
          </dd>
        </div>
        {block !== null && (
          <div className="flex gap-2">
            <dt className="text-ink-faint">time</dt>
            <dd className="whitespace-nowrap text-ink-bright">{formatUtc(block.timestamp)}</dd>
          </div>
        )}
        {pools.also.map((p) => (
          <div key={p.pool} className="flex gap-2">
            <dt className="whitespace-nowrap text-ink-faint">also used</dt>
            <dd className="text-ink-bright">
              {`${capitalise(p.pool)} pool, `}
              {p.zat === "not-carried" ? "amount not in our index" : "its balance unchanged"}
            </dd>
          </div>
        ))}
        {card.restZat !== null && card.restZat > 0 && (
          <div className="flex w-full gap-2">
            <dt className="whitespace-nowrap text-ink-faint">not shown</dt>
            <dd className="text-ink-bright">
              <span className="whitespace-nowrap">{formatZec(card.restZat)}</span> went in beyond
              what came out and the fee
            </dd>
          </div>
        )}
        <div className="flex w-full gap-2">
          <dt className="whitespace-nowrap text-ink-faint">{card.limitLabel.toLowerCase()}</dt>
          <dd className="text-ink-bright">{card.limit}</dd>
        </div>
      </dl>
    </>
  );
}
