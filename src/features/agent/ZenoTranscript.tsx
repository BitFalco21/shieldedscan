"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { AgentExchange } from "./AgentExchange";
import { nextQuestions } from "./next-questions";
import { focusNewestTurn, showLastTurn } from "./show-turn";
import type { useZenoConversation } from "./use-zeno-conversation";

export interface ZenoTranscriptProps {
  conversation: ReturnType<typeof useZenoConversation>;
  /** Shown before the first question. */
  empty: ReactNode;
  /**
   * Offer `clear` at the top of the transcript, for a panel whose header has no room for it. Hidden while a turn runs, which would abandon an answer being paid for.
   */
  onClear?: () => void;
  /** Below the conversation, in the same scroll: the disclosures, in a panel too short to pin them. */
  footer?: ReactNode;
  className?: string;
}

/**
 * The scrolling conversation of a narrow Zeno panel — the `/learn` drawer and the bubble — drawn
 * with the console's own `AgentExchange`, so answers, sources, the trail and anything an answer
 * learns to carry later render the same in all three places.
 *
 * While a turn runs, it follows the steps down the pane, and once the turn settles it starts the
 * reader at the turn's question (`showLastTurn`).
 */
export function ZenoTranscript({
  conversation,
  empty,
  onClear,
  footer,
  className,
}: ZenoTranscriptProps) {
  const { exchanges, busy, heldForEdit, beginEdit, askAgain, send } = conversation;
  const paneRef = useRef<HTMLDivElement>(null);
  const lastIndex = exchanges.length - 1;

  useEffect(() => {
    const pane = paneRef.current;
    if (pane === null || exchanges.length === 0) return;
    if (busy) {
      pane.scrollTop = pane.scrollHeight;
      return;
    }
    showLastTurn(pane);
  }, [exchanges, busy]);

  return (
    <div ref={paneRef} className={["min-h-0 flex-1 overflow-y-auto", className ?? ""].join(" ")}>
      {exchanges.length === 0 ? (
        empty
      ) : (
        <>
          {onClear !== undefined && !busy && (
            <div className="mb-2 flex justify-end">
              <button
                type="button"
                onClick={onClear}
                className="cursor-pointer text-xs text-ink-faint hover:text-green"
                title="Discard this conversation — it is not stored anywhere, so this cannot be undone"
              >
                <span aria-hidden className="text-green/50">
                  &gt;{" "}
                </span>
                clear
              </button>
            </div>
          )}
          <div data-turns aria-live="polite" className="space-y-6">
            {exchanges.map((exchange, i) => (
              <AgentExchange
                key={exchange.id}
                exchange={exchange}
                live={busy && i === lastIndex}
                editable={i === lastIndex && heldForEdit === null}
                busy={busy}
                retryable={!busy && i === lastIndex && heldForEdit === null && exchange.retryable}
                separated={i > 0}
                onEdit={beginEdit}
                onAskAgain={askAgain}
                next={
                  i === lastIndex && !busy && heldForEdit === null
                    ? nextQuestions(
                        exchange,
                        exchanges.map((e) => e.question),
                      )
                    : undefined
                }
                onAskNext={(question) => {
                  void send(question);
                  focusNewestTurn(paneRef.current);
                }}
              />
            ))}
          </div>
        </>
      )}
      {footer}
    </div>
  );
}
