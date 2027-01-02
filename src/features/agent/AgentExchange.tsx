import type { ReactNode } from "react";
import { CopyButton } from "@/components/CopyButton";
import { agentModel, cardKey, chartKey, exportKey, tableKey } from "@/domain";
import { AgentCard } from "./AgentCard";
import { AgentChart } from "./AgentChart";
import { AgentNextQuestions } from "./AgentNextQuestions";
import { AgentExport } from "./AgentExport";
import { AnswerMarkdown } from "./AnswerMarkdown";
import { splitOpening } from "./answer-blocks";
import { AgentSources } from "./AgentSources";
import { AgentTable } from "./AgentTable";
import { AgentTrail } from "./AgentTrail";
import type { Exchange } from "./exchange";
import { ModelLogo } from "./ModelLogo";

/**
 * One turn of the conversation: the question as typed, the trail of what Zeno did, the answer,
 * its sources, and the controls that act on it.
 */

export interface AgentExchangeProps {
  exchange: Exchange;
  /** The request for this turn is in flight. */
  live: boolean;
  /** Whether `edit` belongs here: the last turn, with no edit already pending. */
  editable: boolean;
  /** Any turn is running — `edit` waits for it, since editing mid-stream abandons a paid answer. */
  busy: boolean;
  /** Whether `ask again` belongs here: the last turn, settled, and worth retrying. */
  retryable: boolean;
  /** Draw a rule above this turn: every turn but the first, where the panel draws none itself. */
  separated: boolean;
  onEdit: () => void;
  onAskAgain: () => void;
  /** Questions to offer next: the last turn's, once it has settled. None draws nothing. */
  next?: readonly string[];
  onAskNext?: (question: string) => void;
  /** Zeno at work, for a phone — where the rail is only a bar. Shown while `live`. */
  stage?: ReactNode;
}

export function AgentExchange({
  exchange,
  live,
  editable,
  busy,
  retryable,
  separated,
  onEdit,
  onAskAgain,
  next = [],
  onAskNext,
  stage,
}: AgentExchangeProps) {
  const settled = exchange.status !== "streaming" && !live;
  const hasAnswer = exchange.answer.trim() !== "";
  const tone = exchange.unanswered ? "dim" : "normal";
  const split =
    exchange.cards.length + exchange.tables.length + exchange.charts.length > 0
      ? splitOpening(exchange.answer)
      : null;
  return (
    // The strongest rule in the pane, since a turn boundary must outweigh the divider above a
    // turn's own sources.
    <article className={separated ? "border-t border-edge pt-6" : undefined}>
      {/* The question is the brightest ink in the turn: it is the reader's own words and what
          they scan for once turns stack up. It carries the prompt it was typed at — `you>` —
          and weight.

          `edit` sits on the question, not at the foot of the turn beside `copy`, where it
          read as an offer to edit the answer: a control's position is a claim about what it
          acts on. It shows for the last turn whether or not an answer arrived — a failed or
          cut-off question is the one you most want to change. */}
      <div className="flex items-start gap-3">
        {/* Focusable by script: the console's list of questions moves the reader here. */}
        <h2
          tabIndex={-1}
          className="min-w-0 flex-1 text-sm leading-snug font-bold break-words text-ink-bright @2xl:text-base"
        >
          <span className="font-normal text-green">you&gt;</span> {exchange.question}
        </h2>
        {editable && (
          <button
            type="button"
            onClick={onEdit}
            disabled={busy}
            className="shrink-0 cursor-pointer text-xs text-ink-faint hover:text-green disabled:cursor-not-allowed"
            // Names the keyboard route too, so the shortcut is discoverable from the control
            // rather than only from a hint nobody reads.
            title="Change this question and ask again (↑ in an empty box)"
          >
            edit
          </button>
        )}
      </div>

      <div className="mt-3 space-y-3">
        {/* The steps, open while the turn runs and folded to one line afterwards. `live` comes
            from the request being in flight, not from `status`: a stream that ends without a
            `done` event leaves the status at "streaming" until `send` settles it. */}
        <AgentTrail
          steps={exchange.steps}
          live={live}
          prose={exchange.live}
          working={exchange.working}
        />

        {live && stage}

        {/* Only `answer` — never `answer + live`. A round's prose is not known to be the
            answer until the round ends, so the live tail is accumulated but not drawn; it
            commits into `answer` in `send`'s `finally`, so the answer appears once, whole,
            and never shrinks. The trail makes the wait legible.

            Labelled `zeno>` — the agent's prompt answering the reader's `you>` — or `zeno>
            couldn't answer`, dimmed, when the text is the server's unanswered closing rather
            than an answer. */}
        {hasAnswer && (
          <div>
            <div
              className={`mb-2 text-xs font-bold ${exchange.unanswered ? "text-warn" : "text-green"}`}
            >
              zeno&gt;{exchange.unanswered ? " couldn't answer" : ""}
            </div>
            <AnswerMarkdown text={split?.opening ?? exchange.answer} tone={tone} />
            {/* The answer's card, tables and charts, under the sentence that introduces them and before
                the detail. They arrive with the answer's end, so they never draw beside a
                half-written sentence. */}
            {exchange.cards.map((card) => (
              <AgentCard key={cardKey(card)} card={card} />
            ))}
            {exchange.tables.map((table) => (
              <AgentTable key={tableKey(table)} table={table} />
            ))}
            {exchange.charts.map((chart) => (
              <AgentChart key={chartKey(chart)} chart={chart} />
            ))}
            {split !== null && (
              <div className="mt-4">
                <AnswerMarkdown text={split.rest} tone={tone} />
              </div>
            )}
            {/* Its data files, after the charts: the answer says what each holds. */}
            {exchange.exports.map((card) => (
              <AgentExport key={exportKey(card)} card={card} />
            ))}
          </div>
        )}
      </div>

      {exchange.note !== null && (
        <p
          className={`mt-3 text-xs ${exchange.status === "failed" ? "text-warn" : "text-ink-faint"}`}
        >
          {exchange.note}
        </p>
      )}

      {/* The turn's footer, once it has settled: its sources, copy, and who answered. Beside a
          half-written answer, copy would copy half an answer. It is handed `exchange.answer`,
          the markdown source in full — never the rendered DOM — and withheld from the
          unanswered closing.

          `ask again` sends the same question in place of this turn, for an ending a retry can
          fix (`Exchange.retryable`). Words rather than a ↻, which is not in the self-hosted
          JetBrains Mono. */}
      {settled &&
        (exchange.sources.length > 0 ||
          retryable ||
          (hasAnswer && (!exchange.unanswered || exchange.answeredBy !== null))) && (
          <footer className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-edge-faint pt-3 text-xs text-ink-faint">
            {retryable && (
              <button type="button" onClick={onAskAgain} className="btn btn-primary px-2.5 py-1">
                <span aria-hidden>&gt; </span>ask again
              </button>
            )}
            {exchange.sources.length > 0 && <AgentSources sources={exchange.sources} />}
            {hasAnswer && !exchange.unanswered && (
              <CopyButton value={exchange.answer} label="answer" withLabel />
            )}
            {hasAnswer && exchange.answeredBy !== null && (
              <span className="flex items-center gap-1.5 text-[11px] whitespace-nowrap @2xl:ml-auto">
                <ModelLogo model={exchange.answeredBy.model} className="h-3.5 w-3.5" />
                {agentModel(exchange.answeredBy.model).name} TEE · {exchange.answeredBy.effort}
              </span>
            )}
          </footer>
        )}

      {settled && next.length > 0 && onAskNext !== undefined && (
        <AgentNextQuestions questions={next} onAsk={onAskNext} />
      )}
    </article>
  );
}
