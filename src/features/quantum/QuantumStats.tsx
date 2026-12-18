import { NU7, type PostQuantumSummary, type QuantumSupply } from "@/domain";
import { StatCard } from "@/components/StatCard";
import { StatGrid } from "@/components/StatGrid";
import { Unmeasured } from "@/components/Unmeasured";
import { formatCount, formatSharePct, formatZec, formatZecWhole } from "@/lib/format";
import { SHARE_TITLE, formatWholeZec } from "./quantum-format";

export interface QuantumStatsProps {
  supply: QuantumSupply | null;
  /** Post-quantum coins across the chain; null when they could not be read. */
  postQuantum: PostQuantumSummary | null;
}

/** NU7's mainnet height, from the deployment constant rather than restated. */
const NU7_AT = NU7.activationHeight.mainnet;
// A non-breaking space keeps "block" with its number when the line wraps on a phone.
const NU7_BLOCK = NU7_AT === null ? "NU7" : `NU7, block\u00a0${formatCount(NU7_AT)}`;

/**
 * Three figures from the same supply read as the hero: Ironwood's share of the shielded value that
 * can still move, what is still in the two pools with no recovery path, and Sprout. Each names
 * both terms, and the whole-ZEC figures are the hero's apportioned ones, so they add up across
 * the page.
 */
export function QuantumStats({ supply, postQuantum }: QuantumStatsProps) {
  const ironwood = supply?.parts.find((p) => p.id === "ironwood") ?? null;
  const os = supply?.parts.find((p) => p.id === "orchard-sapling") ?? null;
  return (
    <StatGrid columns={4} className="mt-4">
      <StatCard
        label={SHARE_TITLE}
        value={
          supply?.ironwoodShareOfIosPct == null ? (
            <Unmeasured />
          ) : (
            formatSharePct(supply.ironwoodShareOfIosPct)
          )
        }
        sub={
          ironwood && os
            ? `${formatCount(ironwood.wholeZec)} of ${formatWholeZec(ironwood.wholeZec + os.wholeZec)}`
            : undefined
        }
      />
      <StatCard
        label="Still in Orchard and Sapling"
        value={os ? formatWholeZec(os.wholeZec) : <Unmeasured />}
        sub={
          supply
            ? `${formatCount(supply.orchardWholeZec)} Orchard · ${formatCount(supply.saplingWholeZec)} Sapling`
            : undefined
        }
      />
      {/* Without a read there is no height either, so the card cannot say whether NU7 has passed:
          it names the pool and states nothing about it. */}
      <StatCard
        label={
          supply === null ? "Sprout" : supply.sproutSpendable ? "In Sprout" : "Frozen in Sprout"
        }
        value={supply ? formatZecWhole(supply.sproutZat) : <Unmeasured />}
        sub={
          supply === null
            ? undefined
            : supply.sproutSpendable
              ? `Unspendable from ${NU7_BLOCK}.`
              : `Unspendable since ${NU7_BLOCK}. Not burned, and may never be re-enabled.`
        }
      />
      {/* Read from the chain index at its own tip, so it prints that block rather than borrowing
          the supply read's. Part of the transparent pool, not a pool of its own. */}
      <StatCard
        label="In post-quantum coins"
        value={postQuantum ? formatZec(postQuantum.unspentZat) : <Unmeasured />}
        sub={
          postQuantum
            ? `${formatCount(postQuantum.fundedAddresses)} ${postQuantum.fundedAddresses === 1 ? "address" : "addresses"} · part of Transparent above · spendable only with a Bonsai signature · block ${formatCount(postQuantum.height)}`
            : undefined
        }
      />
    </StatGrid>
  );
}
