import { blockSharePct, type MinersGrouping, type MinersOverview } from "@/domain";
import { StatCard } from "@/components/StatCard";
import { StatGrid } from "@/components/StatGrid";
import { Unmeasured } from "@/components/Unmeasured";
import { formatCount, formatSharePct, formatZecCompact } from "@/lib/format";
import { allPayouts, usdText } from "./miners-view";

export interface MinersTilesProps {
  overview: MinersOverview;
  grouped: MinersGrouping;
  livePriceUsd: number | null;
}

/**
 * The window in five figures. "Paid to miners" is what the coinbases paid their miners (subsidy
 * share plus the miner's fees): transparent payout addresses and shielded coinbases, whose payee is
 * not public but whose amount is (ZIP 213). USD values each day at its own close, today at the live
 * price.
 */
export function MinersTiles({ overview, grouped, livePriceUsd }: MinersTilesProps) {
  const paid = allPayouts(overview);
  const usd = usdText(paid.rewardZat, paid.usd, livePriceUsd, true);
  const largest = grouped.pools[0];
  const named = overview.shieldedBlocks - grouped.unnamedShielded.blocks;
  const pct = (n: number) => {
    const p = blockSharePct(n, overview.blocks);
    return p === null ? "—" : formatSharePct(p);
  };
  return (
    <StatGrid columns={5} className="mt-3">
      <StatCard
        label="PAID TO MINERS"
        value={
          paid.rewardZat === null ? (
            <Unmeasured />
          ) : (
            <>
              {/* Short of every block the sum is a floor, as the table's total says. */}
              {paid.complete ? "" : "≥ "}
              {formatZecCompact(paid.rewardZat)}
              <span className="block text-base text-ink-dim">{usd ?? "USD unavailable"}</span>
            </>
          )
        }
        sub={
          paid.complete
            ? `${formatCount(paid.blocks)} blocks`
            : `from ${formatCount(paid.blocks)} of ${formatCount(overview.blocks)} blocks`
        }
      />
      <StatCard
        label="BLOCKS"
        value={formatCount(overview.blocks)}
        sub={`${pct(overview.shieldedBlocks)} shielded coinbase`}
      />
      <StatCard
        label="POOLS ACTIVE"
        value={formatCount(grouped.pools.length)}
        sub={`+ ${formatCount(overview.unattributed.addresses)} unattributed ${
          overview.unattributed.addresses === 1 ? "address" : "addresses"
        }`}
      />
      <StatCard
        label="LARGEST POOL"
        value={
          largest === undefined ? (
            "—"
          ) : (
            <>
              {largest.pool.name}
              <span className="text-base text-ink-dim"> {pct(largest.blocks)}</span>
            </>
          )
        }
        sub={
          largest === undefined
            ? "no reviewed pool mined here"
            : largest.addresses.length === 0
              ? "named by its own tag"
              : `${largest.addresses.length} payout ${largest.addresses.length === 1 ? "address" : "addresses"}`
        }
      />
      <StatCard
        label="SHIELDED COINBASE"
        value={formatCount(overview.shieldedBlocks)}
        sub={
          named > 0
            ? `blocks; ${formatCount(named)} named by a pool's own tag`
            : "blocks; payee not public"
        }
      />
    </StatGrid>
  );
}
