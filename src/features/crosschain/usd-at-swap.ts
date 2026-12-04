import type { CrossChainTransfer, CrossChainVolumeSide } from "@/domain";
import { ZATS_PER_ZEC } from "@/domain";
import { formatUsdCompact, formatUsdExact } from "@/lib/format";
import type { UsdPair } from "@/lib/usd-then-now";

/**
 * Swap-time dollars, compact, with `≥` whenever some swap carried no venue price: the figure is
 * then a floor within the public-venue floor, and the sign is part of the number.
 */
export function formatUsdAtSwap(side: CrossChainVolumeSide): string {
  const floor = side.usdCoveredTransfers < side.transfers;
  return `${floor ? "≥ " : ""}${formatUsdCompact(side.usdAtSwap)}`;
}

/**
 * A transfer's Zcash leg in dollars, `[at swap, now]`, formatted as `TransferLeg` prints it so the
 * two compare as a reader sees them. "At swap" is the venue's figure; "now" is the leg's ZEC at
 * today's tracked price. Either is null when it does not exist.
 */
export function zcashUsdPair(
  transfer: Pick<CrossChainTransfer, "usdValueAtSwap" | "zecAmountZat">,
  priceUsd: number | null,
): UsdPair {
  return [
    transfer.usdValueAtSwap === null ? null : `≈ ${formatUsdExact(transfer.usdValueAtSwap)}`,
    priceUsd === null
      ? null
      : `≈ ${formatUsdExact((transfer.zecAmountZat / ZATS_PER_ZEC) * priceUsd)}`,
  ];
}
