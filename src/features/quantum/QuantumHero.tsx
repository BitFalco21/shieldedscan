import type { QuantumPart, QuantumSupply } from "@/domain";
import { DataUnavailable } from "@/components/DataUnavailable";
import { formatCount, formatZecWhole } from "@/lib/format";
import { coinTicker } from "@/lib/network";
import { QUANTUM_PART_INK, QuantumSupplyBar } from "./QuantumSupplyBar";
import { formatPartShare, formatWholeZec } from "./quantum-format";

export interface QuantumHeroProps {
  /** Null when the supply read failed or a pool was missing: no figure is shown in its place. */
  supply: QuantumSupply | null;
}

const PART_LABEL: Record<QuantumPart["id"], readonly [string, string]> = {
  ironwood: ["Ironwood", "recoverable notes"],
  "orchard-sapling": ["Orchard + Sapling", "no recovery"],
  sprout: ["Sprout", "no recovery"],
  transparent: ["Transparent", "no recovery yet"],
};

/** "the NU6 lockbox (80,427 ZEC), the NSM balance (402 ZEC) and Sprout (below)". */
function leftOut(supply: QuantumSupply): string {
  const items = [
    `the NU6 lockbox (${formatZecWhole(supply.lockboxZat)})`,
    ...(supply.fdldfZat === undefined
      ? []
      : [
          `the FDLDF lockbox (${supply.fdldfZat === null ? "unavailable" : formatZecWhole(supply.fdldfZat)})`,
        ]),
    `the NSM balance (${supply.nsmZat === null ? "unavailable" : formatZecWhole(supply.nsmZat)})`,
    ...(supply.sproutSpendable ? [] : ["Sprout (below)"]),
  ];
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/**
 * Ironwood's balance as a share of circulating supply, and the bar that splits circulating supply
 * by what a quantum future means for it. Every figure is from one supply read, at the block it
 * names, and the shown parts add up to the shown total.
 */
export function QuantumHero({ supply }: QuantumHeroProps) {
  if (supply === null) {
    return <DataUnavailable what="The pool balances" />;
  }
  const ironwood = supply.parts.find((p) => p.id === "ironwood")!;
  const spoken = `Circulating supply: ${supply.parts
    .map((p) => `${formatPartShare(p)} ${PART_LABEL[p.id][0]}`)
    .join(", ")}`;

  return (
    <section className="panel p-4 sm:p-5" aria-labelledby="quantum-held">
      <div className="grid items-center gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <h2 id="quantum-held" className="microlabel">
            Held in quantum-recoverable notes
          </h2>
          <p className="mt-3 text-4xl font-light text-green tabular-nums sm:text-5xl">
            {formatCount(ironwood.wholeZec)}{" "}
            <span className="text-xl text-ink-dim">{coinTicker}</span>
          </p>
          <p className="mt-3 text-sm text-ink">
            {`${formatPartShare(ironwood)} of circulating supply `}
            <span className="text-ink-faint tabular-nums">
              {`· ${formatCount(ironwood.wholeZec)} of ${formatWholeZec(supply.circulatingWholeZec)}`}
            </span>
          </p>
          <p className="mt-2.5 max-w-md text-xs leading-relaxed text-ink-faint">
            {`The Ironwood pool, at block ${formatCount(supply.height)}. Built so a future recovery protocol can return these funds, if today's cryptography is switched off before quantum attacks are practical. That protocol is not deployed yet. An upper bound: wallets build and check notes this way, but the spend proof does not, so a note made by other software might not be recoverable.`}
          </p>
        </div>
        <div className="min-w-0">
          <QuantumSupplyBar parts={supply.parts} ariaLabel={spoken} />
          <dl className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2.5 text-xs sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:gap-x-4 sm:text-sm">
            {supply.parts.map((p) => (
              <div key={p.id} className="contents" data-part={p.id}>
                <dt className="flex min-w-0 items-baseline gap-2">
                  <svg
                    viewBox="0 0 10 10"
                    className={`size-2.5 shrink-0 self-center ${QUANTUM_PART_INK[p.id]}`}
                    aria-hidden
                  >
                    <rect width="10" height="10" rx="2" fill="currentColor" />
                  </svg>
                  <span>
                    {`${PART_LABEL[p.id][0]} `}
                    <span className="text-ink-faint">{`· ${PART_LABEL[p.id][1]}`}</span>
                  </span>
                </dt>
                <dd className="text-right tabular-nums">{formatCount(p.wholeZec)}</dd>
                <dd className="hidden text-right text-ink-dim tabular-nums sm:block">
                  {formatPartShare(p)}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs leading-relaxed text-ink-faint">
            {`Circulating supply leaves out ${leftOut(supply)}.`}
          </p>
        </div>
      </div>
    </section>
  );
}
