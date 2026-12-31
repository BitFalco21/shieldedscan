import { StartPreviewFigure } from "./StartPreviewFigure";
import type { StartPreviews } from "./start-previews";
import { START_CARDS, START_TOPICS } from "./start-questions";

/**
 * The console before the first question: six cards that ask one, each showing the kind of answer it
 * opens with today's figures, and a row of topics that fill the box.
 *
 * A card is a tall tile in a wide pane and a row in a narrow one, so a phone sees all six above the
 * question box. It switches on the pane's own width (`agent.css`), not the window's.
 */

export interface AgentEmptyStateProps {
  previews: StartPreviews;
  onPick: (question: string) => void;
  onPrefill: (question: string) => void;
  disabled: boolean;
}

export function AgentEmptyState({ previews, onPick, onPrefill, disabled }: AgentEmptyStateProps) {
  return (
    <div className="zeno-start">
      <div>
        <h2 className="text-lg leading-snug font-bold text-ink-bright @2xl:text-[22px]">
          What do you want to know about Zcash?
        </h2>
        <p className="zeno-start-lede mt-1 text-xs leading-relaxed text-ink-dim @2xl:text-[13px]">
          Zeno looks it up on the chain and answers with tables, charts and links.
        </p>
      </div>

      <ul className="zeno-cards">
        {START_CARDS.map((card) => {
          const preview = previews[card.id];
          return (
            <li key={card.id} className="flex min-w-0">
              <button
                type="button"
                disabled={disabled}
                onClick={() => onPick(card.question)}
                className="zeno-card group"
              >
                {/* Decoration for a screen reader: the button's name is its question, and the
                    answer states every figure in words. */}
                <span aria-hidden className="zeno-card-preview">
                  {preview === null ? (
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="m-auto max-h-9 text-green-dim"
                    >
                      <path d={card.icon} />
                    </svg>
                  ) : (
                    <StartPreviewFigure preview={preview} />
                  )}
                </span>
                <span className="zeno-card-text">
                  <span aria-hidden className="zeno-card-kind">
                    <span className="microlabel">{card.kind.toUpperCase()}</span>
                    {preview !== null && <span className="text-ink-faint">{preview.scope}</span>}
                    {preview !== null && preview.form !== "chart" && preview.form !== "figure" && (
                      <span className="zeno-narrow basis-full text-ink-faint">{preview.note}</span>
                    )}
                  </span>
                  <span className="block text-[13px] leading-snug text-ink group-hover:text-ink-bright @2xl:text-sm">
                    {card.question}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-center gap-2">
        <span className="microlabel mr-1">ALSO ASK ABOUT</span>
        {START_TOPICS.map((topic) => (
          <button
            key={topic.label}
            type="button"
            disabled={disabled}
            onClick={() => onPrefill(topic.question)}
            title={`Puts “${topic.question}” in the box`}
            className="cursor-pointer rounded-sm border border-edge-faint px-2 py-1 text-xs text-ink-dim hover:border-edge-strong hover:text-green disabled:cursor-not-allowed max-sm:min-h-9"
          >
            {topic.label}
          </button>
        ))}
      </div>
    </div>
  );
}
