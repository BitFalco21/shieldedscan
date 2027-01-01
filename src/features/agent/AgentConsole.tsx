"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AgentComposer } from "./AgentComposer";
import { clearHandoff, peekHandoff } from "./bubble/handoff";
import { AgentEmptyState } from "./AgentEmptyState";
import { AgentExchange } from "./AgentExchange";
import { nextQuestions } from "./next-questions";
import { focusNewestTurn, showTurn, turnInView } from "./show-turn";
import type { StartPreviews } from "./start-previews";
import { useZenoConversation } from "./use-zeno-conversation";
import { ZenoLive } from "./ZenoLive";
import { ZenoRail } from "./ZenoRail";

/**
 * Zeno's console: the rail, the conversation and the composer in one frame — the whole of
 * `/ai-agent`. The frame fills the window below the site's nav so the page reads as an
 * application; the site footer is one scroll below.
 *
 * Stores nothing — no localStorage, no cookie, no history beyond this component's state, which
 * dies with the tab. `/privacy` makes that claim on this feature's behalf, so it must be true
 * here. It is also why there is no "share this question": a share link would have to carry or
 * store the conversation.
 *
 * The transcript is an `aria-live="polite"` region so a screen reader hears the answer arrive
 * without the stream interrupting itself on every token.
 */

export interface AgentConsoleProps {
  /** The start cards' live figures. */
  previews: StartPreviews;
  /** The disclosures, rendered once inside the rail (below the conversation on a phone). */
  about?: ReactNode;
}

export function AgentConsole({ previews, about }: AgentConsoleProps) {
  // A conversation the bubble's ↗ carried here, read once and then let go of.
  const [seed] = useState(peekHandoff);
  useEffect(() => clearHandoff(), []);
  const {
    draft,
    setDraft,
    exchanges,
    busy,
    heldForEdit,
    inputRef,
    zenoTurn,
    send,
    stop,
    askAgain,
    beginEdit,
    cancelEdit,
    clearConversation,
  } = useZenoConversation(undefined, { seed: seed ?? undefined });
  const paneRef = useRef<HTMLDivElement>(null);
  const [reading, setReading] = useState(0);

  const lastIndex = exchanges.length - 1;
  const lastExchange = exchanges[lastIndex];
  const lastId = lastExchange?.id;
  const next =
    lastExchange === undefined
      ? []
      : nextQuestions(
          lastExchange,
          exchanges.map((e) => e.question),
        );

  /** The scroll it causes is what marks the turn in the rail's list. */
  const jump = useCallback((index: number) => {
    if (paneRef.current !== null) showTurn(paneRef.current, index);
  }, []);

  // A new question goes to the top of the pane and stays there: its steps and its answer grow
  // below it, so nothing the reader has started on moves. The last turn is at least as tall as the
  // pane (`zeno-turn-last`), which is what lets a short one reach the top.
  useEffect(() => {
    if (lastId !== undefined) jump(lastIndex);
  }, [lastId, lastIndex, jump]);

  return (
    <div className="zeno-frame">
      <ZenoRail
        turn={zenoTurn}
        exchanges={exchanges}
        reading={Math.min(reading, lastIndex)}
        busy={busy}
        onJump={(index) => {
          jump(index);
          paneRef.current
            ?.querySelectorAll<HTMLElement>("[data-turns] article h2")
            [index]?.focus({ preventScroll: true });
        }}
        onNew={clearConversation}
      >
        {about}
      </ZenoRail>

      <section aria-label="Conversation with Zeno" className="zeno-main">
        <div
          ref={paneRef}
          data-zeno-pane
          className="zeno-pane"
          onScroll={(e) => setReading(turnInView(e.currentTarget))}
        >
          {exchanges.length === 0 ? (
            <AgentEmptyState
              previews={previews}
              onPick={(question) => void send(question)}
              onPrefill={(question) => {
                setDraft(question);
                inputRef.current?.focus({ preventScroll: true });
              }}
              disabled={busy || heldForEdit !== null}
            />
          ) : (
            <div data-turns aria-live="polite">
              {exchanges.map((exchange, i) => (
                <div
                  key={exchange.id}
                  className={i === lastIndex ? "zeno-turn zeno-turn-last" : "zeno-turn"}
                >
                  <AgentExchange
                    exchange={exchange}
                    live={busy && i === lastIndex}
                    // Absent, not disabled, while an edit is pending: the turn showing it would
                    // then be an earlier one, and `beginEdit` refuses that.
                    editable={i === lastIndex && heldForEdit === null}
                    busy={busy}
                    retryable={
                      !busy && i === lastIndex && heldForEdit === null && exchange.retryable
                    }
                    separated={false}
                    onEdit={beginEdit}
                    onAskAgain={askAgain}
                    next={i === lastIndex && !busy && heldForEdit === null ? next : undefined}
                    onAskNext={(question) => {
                      void send(question);
                      focusNewestTurn(paneRef.current);
                    }}
                    stage={
                      // A phone has no rail figure to watch, so the working Zeno comes into the
                      // turn itself while it runs. Decorative: the trail above says it in words.
                      i === lastIndex ? (
                        <div
                          aria-hidden
                          className="zeno-wash flex justify-center overflow-hidden rounded-md border border-edge-faint py-1.5 lg:hidden"
                        >
                          <ZenoLive turn={zenoTurn} stage className="w-[220px]" />
                        </div>
                      ) : undefined
                    }
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="zeno-dock">
          <AgentComposer
            draft={draft}
            onDraftChange={setDraft}
            busy={busy}
            editPending={heldForEdit !== null}
            canRecall={exchanges.length > 0}
            conversing={exchanges.length > 0}
            inputRef={inputRef}
            onSend={() => void send()}
            onStop={stop}
            onRecall={beginEdit}
            onCancelEdit={cancelEdit}
          />
        </div>
      </section>
    </div>
  );
}
