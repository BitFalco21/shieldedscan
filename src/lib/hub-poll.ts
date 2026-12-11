import type { HubQueueState } from "@/domain";

/** `/api/hub-queue`'s answer: the txid it is about, and where that transaction is now. */
export interface HubPollResponse {
  txid: string;
  state: HubQueueState;
}

/**
 * Consecutive `unknown` answers before the page gives up waiting. The hub drains its queue before
 * its indexer has the batch (`Hub::lookup` in zero-indexer's `hub/src/server.rs`), so one
 * `unknown` right after a flush is expected and must not turn a waiting page into a 404.
 */
export const UNKNOWN_BEFORE_GIVING_UP = 3;

export interface HubPollStep {
  /** Re-render the page on the server: it will show the transaction, a new panel, or the 404. */
  reload: boolean;
  /** Consecutive `unknown` answers so far. */
  unknownStreak: number;
}

/**
 * What the waiting page does with one poll answer. `null` is a poll that failed or did not parse.
 *
 * The page re-renders only on an answer that changes what it should show: the transaction is here,
 * the hub has just published it, or the hub has said `unknown` several times running. Anything
 * transient (`unavailable`, a failed poll) keeps the panel as it is and keeps polling, so an outage
 * of ours or the hub's never reads as "this transaction is gone".
 */
export function hubPollStep(
  shown: HubQueueState,
  answer: HubQueueState | null,
  unknownStreak: number,
): HubPollStep {
  switch (answer) {
    case "found":
      return { reload: true, unknownStreak: 0 };
    case "published":
      return { reload: shown !== "published", unknownStreak: 0 };
    case "queued":
      return { reload: shown !== "queued", unknownStreak: 0 };
    case "unknown": {
      const streak = unknownStreak + 1;
      return { reload: streak >= UNKNOWN_BEFORE_GIVING_UP, unknownStreak: streak };
    }
    default:
      return { reload: false, unknownStreak };
  }
}
