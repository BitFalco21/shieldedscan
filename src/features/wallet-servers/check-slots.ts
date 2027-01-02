import type { WalletServerState } from "@/domain";
import { DAY_SECONDS } from "@/domain/time";
import { WALLET_CHECK_INTERVAL_SECONDS } from "@/domain/wallet-servers";

export interface CheckSlot {
  /** When the check began; for an hour without one, about when it was due. */
  at: number;
  /** Null where there is no result: no check that counts, or this server was not in it. */
  state: WalletServerState | null;
  /** Whether a check ran then, so that only a real time is given to the minute. */
  ran: boolean;
}

/**
 * The checks of the last day with the hours that have none filled in, oldest first: a reader who
 * points at a gap is told that it is one, not the result of the bar beside it.
 */
export function checkSlots(
  day: readonly (WalletServerState | null)[],
  checks: readonly number[],
  asOf: number,
): CheckSlot[] {
  const step = WALLET_CHECK_INTERVAL_SECONDS;
  const slots: CheckSlot[] = [];
  const due = (at: number): CheckSlot => ({ at, state: null, ran: false });

  const first = checks[0] ?? asOf + step / 2;
  for (let at = first - step; at >= asOf - DAY_SECONDS; at -= step) slots.unshift(due(at));
  checks.forEach((at, i) => {
    slots.push({ at, state: day[i] ?? null, ran: true });
    // Half an interval of slack: a check that began a little late leaves no gap.
    const next = checks[i + 1] ?? asOf;
    for (let gap = at + step; gap <= next - step / 2; gap += step) slots.push(due(gap));
  });
  return slots;
}
