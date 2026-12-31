import type { ReactNode } from "react";
import type { Exchange } from "./exchange";
import { ZenoLive } from "./ZenoLive";
import { ZenoPrivacy } from "./ZenoPrivacy";
import type { ZenoTurn } from "./zeno-mood";

/**
 * Zeno's rail: the frame's left column on a wide screen, and the slim bar above the conversation
 * on a phone. One element serves both, because it carries the page's only `<h1>` and the
 * disclosures, and rendering either twice is a defect.
 *
 * Below `lg` the `<aside>` is `display: contents` (`.zeno-rail`), so its parts become items of the
 * frame's column: the head is the bar at the top, the middle is hidden, and the disclosures move
 * below the conversation.
 *
 * The middle says how Zeno answers until there is a conversation, then lists its questions: a long
 * transcript is otherwise only a scrollbar. Zeno persists throughout, acting out the turn; there
 * is no status pill beside it, because the trail already says in words what the turn is doing.
 */

const HOW_IT_ANSWERS: readonly { text: string; icon: string }[] = [
  {
    text: "looks every figure up",
    icon: "M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0zM20 20l-4.7-4.7",
  },
  { text: "shows each lookup", icon: "M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1" },
  { text: "links its sources", icon: "M7 17 17 7M9 7h8v8" },
  {
    // A key, struck through.
    text: "never asks for a key",
    icon: "M11 15.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0zM10 13l9-9M16 7l2 2M13.5 9.5l2 2M3 3l18 18",
  },
];

export interface ZenoRailProps {
  /** The turn Zeno acts out: the last exchange, or null with nothing asked. */
  turn: ZenoTurn | null;
  exchanges: readonly Exchange[];
  /** The turn being read, marked in the list. */
  reading: number;
  busy: boolean;
  onJump: (index: number) => void;
  /** Discards the conversation. Not offered while a turn runs, which would abandon a paid answer. */
  onNew: () => void;
  /** The disclosures, rendered once — at the foot of the rail, or below the console on a phone. */
  children?: ReactNode;
}

const NEW_TITLE = "Clears this conversation. It is not stored anywhere, so this cannot be undone";

export function ZenoRail({
  turn,
  exchanges,
  reading,
  busy,
  onJump,
  onNew,
  children,
}: ZenoRailProps) {
  const conversing = exchanges.length > 0;
  return (
    <aside aria-label="Zeno" className="zeno-rail">
      <div className="zeno-rail-head">
        <ZenoLive turn={turn} variant="head" className="w-[34px] lg:hidden" />
        <div className="hidden justify-center lg:flex">
          <ZenoLive turn={turn} stage className="zeno-rail-figure" />
        </div>
        <h1
          translate="no"
          className="zeno-wordmark zeno-rail-name w-fit text-sm lg:mx-auto lg:mt-2"
        >
          ZENO
        </h1>
        <p className="zeno-rail-tagline text-center text-sm font-bold text-ink-bright">
          ask the chain.
        </p>
        <ZenoPrivacy variant="pill" className="ml-auto lg:hidden" />
        {conversing && !busy && (
          <button
            type="button"
            onClick={onNew}
            aria-label="new conversation"
            title={NEW_TITLE}
            className="btn btn-secondary min-h-9 px-2.5 py-1 lg:hidden"
          >
            <span aria-hidden className="text-green">
              +{" "}
            </span>
            new
          </button>
        )}
      </div>

      <div className="zeno-rail-middle">
        {conversing ? (
          <>
            {/* Kept in place while a turn runs, so the list below never jumps. */}
            <button
              type="button"
              onClick={onNew}
              disabled={busy}
              title={NEW_TITLE}
              className="btn btn-secondary w-full px-3 py-2 text-left"
            >
              <span aria-hidden className="text-green">
                +{" "}
              </span>
              new conversation
            </button>
            <nav aria-label="Questions in this conversation" className="mt-4">
              <div className="microlabel">THIS CONVERSATION</div>
              <ol className="mt-2">
                {exchanges.map((exchange, i) => (
                  <li key={exchange.id}>
                    <button
                      type="button"
                      aria-current={i === reading ? "true" : undefined}
                      onClick={() => onJump(i)}
                      className={`block w-full cursor-pointer border-l-2 py-1.5 pl-3 text-left text-xs leading-snug ${
                        i === reading
                          ? "border-green text-ink-bright"
                          : "border-edge-faint text-ink-dim hover:border-edge-strong hover:text-ink"
                      }`}
                    >
                      <span className="line-clamp-2 break-words">{exchange.question}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </nav>
          </>
        ) : (
          <>
            <div className="microlabel">HOW ZENO ANSWERS</div>
            <ul className="mt-2.5 space-y-2 text-xs text-ink-dim">
              {HOW_IT_ANSWERS.map((item) => (
                <li key={item.text} className="flex items-center gap-2.5">
                  <svg
                    aria-hidden
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="shrink-0 text-green-dim"
                  >
                    <path d={item.icon} />
                  </svg>
                  <span>{item.text}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <div className="zeno-rail-foot">
        <ZenoPrivacy variant="card" className="zeno-rail-privacy mb-3" />
        {children}
      </div>
    </aside>
  );
}
