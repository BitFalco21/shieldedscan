import type { MinerAddressRow, MinerUsdParts } from "@/domain";
import { AddressLink } from "@/components/AddressLink";
import { formatCount } from "@/lib/format";
import { usdText, zecShort } from "./miners-view";

export interface PoolAddressRowsProps {
  /** The id the opening row's button controls. */
  id: string;
  rows: readonly MinerAddressRow[];
  livePriceUsd: number | null;
  /** The shielded coinbases the pool's own marker names, when it has any in the window. */
  shielded?: { blocks: number; rewardZat: number | null; usd: MinerUsdParts };
}

const figures = (blocks: number, rewardZat: number | null, usd: string | null) =>
  `${formatCount(blocks)} ${blocks === 1 ? "block" : "blocks"} · ${
    rewardZat === null ? "ZEC unavailable" : zecShort(rewardZat)
  } · ${usd ?? "USD unavailable"}`;

/**
 * A pool's payout addresses, or the largest unattributed ones, under its row: each linked to its
 * page, with its blocks, what they paid, and that valued at each day's close. A pool's shielded
 * coinbases, which have no address, follow as one line.
 */
export function PoolAddressRows({ id, rows, livePriceUsd, shielded }: PoolAddressRowsProps) {
  return (
    <tr id={id} className="hairline-b bg-green-wash">
      <td colSpan={6} className="py-2">
        <ul className="space-y-1.5 pl-5 text-xs">
          {rows.map((r) => (
            <li key={r.address} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <AddressLink address={r.address} edge={6} />
              <span className="text-ink-dim tabular-nums">
                {figures(r.blocks, r.rewardZat, usdText(r.rewardZat, r.usd, livePriceUsd))}
              </span>
            </li>
          ))}
          {shielded === undefined ? null : (
            <li className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <span className="text-green">shielded coinbase · named by its tag</span>
              <span className="text-ink-dim tabular-nums">
                {figures(
                  shielded.blocks,
                  shielded.rewardZat,
                  usdText(shielded.rewardZat, shielded.usd, livePriceUsd),
                )}
              </span>
            </li>
          )}
        </ul>
      </td>
    </tr>
  );
}
