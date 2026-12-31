/** A recorder silent for longer than this is not watching: its own rule (`SPAN_GAP_SEC`). */
export const WATCH_STALE_SEC = 10;

/** The newest row of `mempool_watch_span`: one unbroken run of the mempool recorder. */
export interface WatchSpan {
  id: number;
  startedAt: number;
  lastPollAt: number;
  closedAt: number | null;
  polls: number;
}

export interface WatchVerdict {
  /** The recorder is watching, and everything it listed so far has been read. */
  live: boolean;
  /** Set when watching was interrupted; `to` is null while it still is. */
  gap: { from: number; to: number | null } | null;
}

/** The recorder is watching at this moment, and has completed a poll since it began to. */
export const isWatching = (span: WatchSpan | null, now: number): boolean =>
  span !== null &&
  span.closedAt === null &&
  span.polls >= 1 &&
  now - span.lastPollAt <= WATCH_STALE_SEC;

/**
 * Whether the recorder's watch is unbroken since the last read. A span is named by its id and its
 * start, because a span that never completed a poll is started again under the same id. A new span
 * counts only from its first completed poll: the poll is counted after the rows are written, and many
 * spans never complete one.
 */
export class SpanWatch {
  #trusted: WatchSpan | null = null;
  #gapFrom: number | null = null;

  /** The last poll we could rely on, or null when there was none yet. */
  get lastPollAt(): number | null {
    return this.#trusted?.lastPollAt ?? null;
  }

  judge(span: WatchSpan | null, now: number): WatchVerdict {
    const live = isWatching(span, now);
    const before = this.#trusted;
    if (span === null || !live) {
      this.#gapFrom ??= before?.lastPollAt ?? span?.lastPollAt ?? now;
      return { live, gap: { from: this.#gapFrom, to: null } };
    }
    const replaced =
      before !== null && (before.id !== span.id || before.startedAt !== span.startedAt);
    const from = this.#gapFrom ?? (replaced ? before.lastPollAt : null);
    this.#trusted = span;
    this.#gapFrom = null;
    return { live, gap: from === null ? null : { from, to: span.lastPollAt } };
  }
}
