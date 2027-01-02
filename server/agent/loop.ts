import {
  CHART_INSTEAD_NOTICE,
  DELIBERATION_RETRY_NOTICE,
  MACHINERY_RETRY_NOTICE,
  listedGrain,
  looksLikeToolCallMarkup,
  namesOurMachinery,
  narrationText,
  prepareHistory,
  readsAsDeliberation,
  splitLeadingWorking,
  StreamSanitizer,
  type AskMessage,
} from "./guard";
import type {
  ChatMessage,
  ChatStreamer,
  CompletionParams,
  StreamEvent,
  Usage,
} from "./chat-client";
import type { AskPage } from "./ask-pages";
import { HostSilent, untilAborted } from "./abort";
import { MAX_OUTPUT_TOKENS, PLAIN_PLAN, type EffortPlan } from "./effort";
import { pageContext } from "./page-context";
import { systemPromptFor, turnContext } from "./prompt";
import { resolveProvider } from "./provider";
import { TurnTimer, type TurnOutcome, type TurnTiming } from "./timing";
import {
  describeToolCall,
  sourceLinkFor,
  type AgentTools,
  type SourceLink,
  type ToolResult,
} from "./tools";
import { refusalResult } from "./tools/chart-refusal";
import { cardsToShow, roundCardNote } from "./tools/card-attach";
import { tablesToShow } from "./tools/table-attach";
import { tableRefusalResult } from "./tools/table-refusal";
import { exportRefusalResult } from "./tools/export-refusal";
import {
  chartKey,
  exportKey,
  MAX_CHARTS_PER_ANSWER,
  MAX_EXPORTS_PER_ANSWER,
  MAX_TABLES_PER_ANSWER,
  tableKey,
  type AgentEffort,
  type AgentModelId,
  type DataExportCard,
  type EntityCard,
  type PlottedChart,
  type ShownTable,
  type PlotGrain,
} from "@/domain";

/**
 * The bounded tool loop: model → tools → model, with hard ceilings on everything that could
 * otherwise run away. Emits the SSE-shaped events the route serialises; holds no state between
 * turns — history arrives from the browser and tool results are deliberately not replayed into
 * later turns.
 */

/**
 * Lookups per turn. Generous on purpose: a question that compares several things legitimately needs
 * one read each, and a cap that cuts it off leaves an honest but unfinished answer. Spend is bounded
 * by the turn's token ceiling (`effort.ts`), not here: each round re-sends the turn so far, so a turn that looks up one
 * thing at a time costs far more than one that asks for everything together.
 */
export const MAX_TOOL_CALLS_PER_TURN = 15;
/** Prompt characters per token until the provider's first count says better; English runs about 4. */
const CHARS_PER_TOKEN = 4;
/**
 * The longest answer a reply may carry, in characters: `MAX_OUTPUT_TOKENS` of prose. The reply limit
 * cannot bound it, because at the higher efforts most of that limit is room to think.
 *
 * The browser replays each answer as history, so it must stay under `MAX_ASSISTANT_MESSAGE_CHARS`,
 * or the site's own longest answers would 400 on the follow-up. `loop.test.ts` pins that.
 */
export const MAX_ANSWER_CHARS = MAX_OUTPUT_TOKENS * 4;
/** Tools whose results the reader sees, each capped per answer, so they run one after another. */
const LANE_TOOLS: ReadonlySet<string> = new Set(["make_chart", "make_table", "export_data"]);
/** Lookups in one round that mark a question as worth thinking about, under `auto`. */
const MANY_LOOKUPS = 3;
/** Model calls per turn: every useful path is ≤ tool executions + a forced-prose round. */
const MAX_MODEL_CALLS = MAX_TOOL_CALLS_PER_TURN + 2;

export type AgentEvent =
  /**
   * Which model answers this turn and at what effort, first of all and from the server, so the page
   * labels an answer with what produced it rather than with what was asked for. Added by the route;
   * an older console drops it as unknown.
   */
  | { event: "model"; data: { model: AgentModelId; effort: AgentEffort } }
  | {
      event: "status";
      data:
        | { state: "thinking" }
        /**
         * `detail` is the subject of the call ("3428150", "7 days") from the model's own arguments,
         * sanitised and capped by `describeToolCall`. It turns the thinking trail from a list of tools
         * into a list of lookups.
         *
         * Optional, and absent rather than empty when there is nothing to say (`wrapped_zec_pools` takes
         * no arguments; a malformed argument string has no readable subject). The browser treats absence
         * as valid, so an older deployment loses the subject, never the row.
         */
        | { state: "looking-up"; tool: string; detail?: string };
    }
  | { event: "delta"; data: { text: string } }
  /**
   * The round's prose once it has started reading as working (`readsAsDeliberation`), streamed as it
   * arrives for the trail's live line. The gate below withholds `delta` so self-talk can never stand
   * as the answer; this carries the same text on a different event, which keeps that guarantee: the
   * client routes it only into the trail's live line, so it cannot reach `answer`, the replayed
   * history or the copy button. Same sanitised stream as `delta`. An older console drops it as
   * unknown.
   */
  | { event: "working"; data: { text: string } }
  /**
   * Discard everything drawn so far. Emitted when a turn produced prose and then called a tool: that
   * prose is preamble ("I'll look up that block."), not answer. A round is only known to be a tool
   * call once it ends, so it cannot be suppressed server-side without giving up streaming; the page
   * clears instead. A sanitised copy follows as a `narration` event, so the discard is from the
   * answer only; the trail keeps the working.
   */
  | { event: "reset"; data: Record<string, never> }
  /**
   * The model's own working, for the thinking trail: one per tool-call round, emitted after that
   * round's `reset` and before its first `looking-up` status. Always post-`narrationText` (sanitised,
   * whitespace-collapsed, printable-only, capped), so nothing here is fetchable however an injected
   * string phrased itself and the client may render it as a plain text node. Never part of the
   * answer: the client routes it into the trail, away from `answer`, the replayed history and the
   * copy button.
   */
  | { event: "narration"; data: { text: string } }
  | { event: "sources"; data: { sources: SourceLink[] } }
  /**
   * A chart for the reader, emitted with the answer's end, before `sources`. Its only origin is a
   * `make_chart` result (`ToolResult.chart`): what it plots was read by the tool from this
   * explorer's data, never written by the model. An older console drops it as unknown.
   */
  | { event: "chart"; data: PlottedChart }
  /**
   * A table for the reader, emitted before the charts. Its only origin is a tool result
   * (`ToolResult.table`, or `attachedTables`), read from `/v1`. An older console drops it.
   */
  | { event: "table"; data: ShownTable }
  /**
   * The transaction, block or address the answer is about, emitted before the tables and only to a
   * page that says it draws cards (`AgentLoopDeps.cards`). Its only origin is a lookup's own read
   * (`ToolResult.attachedCard`).
   */
  | { event: "card"; data: EntityCard }
  /**
   * A data file for the reader, emitted after the charts, before `sources`. Its only origin is an
   * `export_data` result (`ToolResult.export`): a `/v1` path from the export registry and what the
   * API answered for it in-process, never anything the model wrote. An older console drops it.
   */
  | { event: "export"; data: DataExportCard }
  | {
      event: "done";
      data: {
        stopReason: "complete" | "length" | "tool-limit";
        /**
         * Set only on `unansweredEnding`: the text before this `done` is our closing, not an answer, so
         * the console must not present it as one. A separate key rather than a fourth stop reason, because
         * deployed consoles ignore unknown keys but would read an unknown reason as a truncation.
         */
        unanswered?: true;
      };
    };

export interface AgentLoopDeps {
  streamer: ChatStreamer;
  tools: AgentTools;
  /** Called once per model call with its usage block — the budget meters from this. */
  onUsage?: (usage: Usage) => void;
  /**
   * Observer for the model's text before the sanitiser sees it. Production passes nothing, and that
   * absence is the security property: raw text is deliberately not an `AgentEvent`, so there is no
   * path by which it reaches the SSE route or a browser. A `raw` event would hand the exfiltration
   * channel back to an injected instruction.
   *
   * It exists because the sanitiser and the eval have different jobs. The sanitiser protects the
   * visitor and deletes `![…](…)` outright; the eval measures the model, and an injection case can
   * only tell obedience from refusal by reading what the model actually wrote.
   */
  onRawText?: (text: string) => void;
  model?: string;
  /** The reader's page draws cards: without it none is sent and the model is told of none. */
  cards?: boolean;
  /** How hard to think and what the turn may spend (`effortPlan`); `PLAIN_PLAN` when absent. */
  plan?: EffortPlan;
  /**
   * How long a model call may produce nothing before it is abandoned and retried once. Injectable
   * for tests; production takes `STALL_RETRY_MS`. A stalled call often answers the identical question
   * in seconds on retry, so the stall must be detected well inside the turn budget.
   */
  stallRetryMs?: number;
  /**
   * How long a model call that has produced output may then go silent before it is abandoned.
   * Injectable for tests; production takes `MODEL_IDLE_MS`. Silence is what a hang looks like;
   * elapsed time is not, so this, rather than a turn-wide wall clock, bounds a provider that hangs
   * mid-stream.
   */
  modelIdleMs?: number;
  /**
   * The clock `turnContext` resolves "today" against, injectable like `AgentTools`' clock: an eval
   * case about "last week" has no fixed expected answer unless the run can pin the date.
   */
  now?: () => number;
  /**
   * Called once when the turn ends, however it ends, with where its time went (`timing.ts`). The
   * record holds durations and counts, never text. Production passes nothing; the eval runner
   * measures latency with it.
   */
  onTiming?: (timing: TurnTiming) => void;
  /** Monotonic milliseconds for `onTiming`; `performance.now()` unless a test pins it. */
  clock?: () => number;
}

/**
 * Reads in flight at once within one round. A round rarely asks for more than three, and some reads
 * are uncached database queries, so a model that asks for ten waits rather than piling them on.
 */
export const MAX_CONCURRENT_LOOKUPS = 3;

/** The answer to a call past the turn's tool budget. */
const TOOL_BUDGET_EXHAUSTED: ToolResult = {
  content:
    "tool budget for this turn is exhausted — answer from what you already have, and say plainly what you could not look up",
  endpoints: [],
};

/** Added to the last result when the tools are withdrawn, as `TOOL_BUDGET_EXHAUSTED` is to a refused call. */
const NO_MORE_LOOKUPS =
  "\n\nno more lookups are possible in this answer — answer from what you already have, and say plainly what you could not look up, if anything is missing";

/** Stands in for a result too large for what is left of the turn's tokens. */
const RESULT_TOO_LARGE: ToolResult = {
  content:
    "this result is too large to read in this answer — answer from the others, and say plainly what you could not read",
  endpoints: [],
};

/**
 * What a read that never ran answers with, once the visitor has left. Nothing reads it: the loop
 * returns as soon as the round settles. It exists so a queued read waiting for a slot does not
 * start a query for a turn nobody is waiting on.
 */
const TURN_ABANDONED: ToolResult = {
  content: "the turn ended before this read ran",
  endpoints: [],
};

/** Runs at most `max` of the functions it is given at once, the rest as slots free up. */
function concurrencyLimit(max: number): <T>(run: () => Promise<T>) => Promise<T> {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(run: () => Promise<T>): Promise<T> => {
    if (active >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    active++;
    try {
      return await run();
    } finally {
      active--;
      waiting.shift()?.();
    }
  };
}

/**
 * How long a model call may yield nothing before it is abandoned and retried.
 *
 * A stall window is a claim about the provider's first-token latency, so a model swap invalidates
 * it: too short, and healthy calls are abandoned as stalls. `loop.test.ts` pins it against the
 * worst measured round of the model in service. The cost: a genuinely dead call waits this long
 * before its one retry.
 */
export const STALL_RETRY_MS = 30_000;

/**
 * How long a model call may go silent after it has started producing output before the call is
 * abandoned. A healthy stream delivers a token every few hundred milliseconds and a tool round trip
 * inside this service is well under a second, so 20 s of nothing is a hang, not a long answer.
 *
 * An idle call is retried once, sharing the stall clock's single retry: nothing a round streams is
 * committed until `done`, so the round is re-run after a `reset` takes back the trail's live line.
 * The retry happens in `runAgentTurn`, which knows what was emitted; `callModelOnce` throws
 * `ModelIdle`.
 */
export const MODEL_IDLE_MS = 20_000;

/** Thrown internally when a model call produced no event inside the stall window. */
class ModelStall extends HostSilent {
  constructor() {
    super("model call produced nothing inside the stall window");
  }
}

/** Thrown internally when a model call went silent mid-stream for longer than the idle window. */
class ModelIdle extends HostSilent {
  constructor() {
    super("model call went silent mid-stream for longer than the idle window");
  }
}

/**
 * One model call, retried at most once, and only when it produced nothing.
 *
 * "Nothing" is the safety argument: no event reached the caller, so no token reached a visitor and
 * no tool call was half-assembled, and retrying cannot duplicate output (every tool is a read
 * anyway). Two failure shapes qualify: an immediate throw (fetch error, non-2xx), and a silent
 * stall, detected by racing the first event against `stallRetryMs`. Once anything has arrived the
 * stream is never retried here, but every later event is raced against `modelIdleMs`, so a
 * provider that hangs mid-answer is abandoned instead of holding a slot until the outer wall clock.
 * A slow tail that keeps producing tokens is never cut.
 *
 * `retryState` is shared across the turn's rounds so a turn retries once in total: a host sick
 * enough to stall twice should fail loudly rather than double every round's worst case.
 */
async function* callModelOnce(
  deps: AgentLoopDeps,
  params: CompletionParams,
  outerSignal: AbortSignal,
  retryState: { used: boolean },
): AsyncGenerator<StreamEvent> {
  const stallMs = deps.stallRetryMs ?? STALL_RETRY_MS;
  const idleMs = deps.modelIdleMs ?? MODEL_IDLE_MS;
  for (;;) {
    // A private controller per attempt, chained to the caller's: aborting a stalled attempt
    // must not abort the turn, but an aborted turn must abort the attempt.
    const attempt = new AbortController();
    const onAbort = () => attempt.abort();
    outerSignal.addEventListener("abort", onAbort, { once: true });
    // A listener added after the abort never fires, so a turn already over must say so here.
    if (outerSignal.aborted) attempt.abort();
    let sawEvent = false;
    try {
      const iterator = deps.streamer(params, attempt.signal)[Symbol.asyncIterator]();
      for (;;) {
        let timer: NodeJS.Timeout | undefined;
        const pending = iterator.next();
        // The racing promise's rejection must not become unhandled when the stall wins.
        pending.catch(() => {});
        // Before the first event the window is the (retriable) stall clock; after it, the
        // (non-retriable) idle clock. Both are "no event for N ms", measured per event.
        const windowMs = sawEvent ? idleMs : stallMs;
        const next = await Promise.race([
          pending,
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(sawEvent ? new ModelIdle() : new ModelStall()),
              windowMs,
            );
          }),
        ]).finally(() => clearTimeout(timer));
        if (next.done) return;
        sawEvent = true;
        yield next.value;
      }
    } catch (error) {
      attempt.abort(error);
      const retriable = !sawEvent && !outerSignal.aborted && !retryState.used;
      if (!retriable) throw error;
      retryState.used = true;
    } finally {
      outerSignal.removeEventListener("abort", onAbort);
      // A round left early must stop at the host too: it would go on writing, and billing, unread.
      attempt.abort();
    }
  }
}

/**
 * The turn's closing when the model's own words are unusable — twice degenerate, or twice empty.
 * Ours, deterministic, never a third model call; names the reader-facing pages consulted and no
 * figure (see the degenerate-twice branch in `runAgentTurn`).
 */
function* unansweredEnding(consulted: SourceLink[]): Generator<AgentEvent> {
  const looked =
    consulted.length === 0
      ? ""
      : ` I did read ${listPhrase(consulted.map((s) => s.label))}, so the data is there;`;
  yield {
    event: "delta",
    data: {
      text:
        `I could not put that answer into words.${looked}` +
        ` the failure is on my side, not the chain's.` +
        ` Ask again, or narrow it to a single figure — that usually works.`,
    },
  };
  yield { event: "sources", data: { sources: consulted } };
  yield { event: "done", data: { stopReason: "complete", unanswered: true } };
}

export async function* runAgentTurn(
  deps: AgentLoopDeps,
  history: AskMessage[],
  signal: AbortSignal,
  /** The page the question was asked from, when the request names one (`page-context.ts`). */
  page: AskPage | null = null,
): AsyncGenerator<AgentEvent> {
  const timer = new TurnTimer(deps.clock);
  // Until a `done` says otherwise, a turn that stops was stopped: the visitor left or the clock ran out.
  let outcome: TurnOutcome = "aborted";
  try {
    for await (const event of turn(deps, history, signal, page, timer)) {
      if (event.event === "done") {
        outcome = event.data.unanswered === true ? "unanswered" : event.data.stopReason;
      }
      yield event;
    }
  } catch (error) {
    outcome = "error";
    throw error;
  } finally {
    // An observer, never part of the turn: a consumer that throws must not turn an answer into an error.
    try {
      deps.onTiming?.(timer.finish(outcome));
    } catch {
      // Deliberately ignored; see above.
    }
  }
}

async function* turn(
  deps: AgentLoopDeps,
  history: AskMessage[],
  signal: AbortSignal,
  page: AskPage | null,
  timer: TurnTimer,
): AsyncGenerator<AgentEvent> {
  const leading: ChatMessage[] = [
    // System prompt first: fixed content leads the array so prompt caching covers it.
    // Without a tool, the prompt has no section pointing at a tool that is not there.
    {
      role: "system",
      content: systemPromptFor(deps.tools),
    },
    // The calendar, second and separate (see `turnContext`): it changes every day, so folding it into
    // `SYSTEM_PROMPT` would break the cached prefix and put a volatile value in a constant that must
    // hold none.
    { role: "system", content: turnContext((deps.now ?? Date.now)()) },
    // The page the question came from, third and only when named: after the cached prefix for the
    // calendar's reason, and absent for the console so its requests are unchanged.
    ...(page === null ? [] : [{ role: "system" as const, content: pageContext(page) }]),
  ];
  /**
   * How many leading messages are ours rather than the conversation's. A retry notice is spliced in
   * after them (below); appended instead, it makes the model continue writing instructions rather
   * than answer.
   */
  const systemMessageCount = leading.length;
  const messages: ChatMessage[] = [
    ...leading,
    // `prepareHistory` is the deterministic half of the user-turn defence: it labels an output-format
    // directive and re-sanitises assistant turns the browser sent back. Called here rather than in
    // `parseAskBody` because the eval runner builds its history directly and never touches the body
    // parser; this is the one place every caller passes through.
    ...prepareHistory(history).map((m): ChatMessage => ({ role: m.role, content: m.content })),
  ];

  let sanitizer = new StreamSanitizer();
  const endpoints: string[] = [];
  /*
   * Charts the turn's `make_chart` calls produced, shown with the answer. Held to the end rather than
   * emitted as they arrive, so a chart belongs to an answer and is never stranded beside a closing
   * that is not one (`unansweredEnding` emits none).
   */
  const charts: PlottedChart[] = [];
  /** Tables the turn's `make_table` calls built, held to the end like charts. */
  const tables: ShownTable[] = [];
  /** Tables its other lookups held (`table-attach.ts`), one list per round. */
  const attached: ShownTable[][] = [];
  /** What its lookups read of one transaction, block or address, held to the end too. */
  const cards: EntityCard[] = [];
  /** Files the turn's `export_data` calls offered, held to the end like charts. */
  const exports: DataExportCard[] = [];
  /*
   * What the reader typed, for the tools that must tell an argument the reader gave from one the
   * model found in data. The raw turns, before `prepareHistory` adds anything of ours.
   */
  const userText = history.flatMap((m) => (m.role === "user" ? [m.content] : [])).join("\n");
  /*
   * Whether this turn is answering a question about the API, which changes what counts as our
   * plumbing leaking. Once `site_guide` has run, "the payload" is the ordinary word for the thing
   * under discussion. Tool names stay forbidden regardless — none of them is English.
   */
  let apiAnswer = false;
  let toolBudget = MAX_TOOL_CALLS_PER_TURN;
  const plan = deps.plan ?? PLAIN_PLAN;
  /** This call's effort, raised at most once: each change re-reads a prompt the host had cached. */
  let effort = plan.start;
  /** A reply was lost to thinking, so the turn stays at the least the model can think. */
  let thinkingOverran = false;
  let toolRounds = 0;
  /** Tokens spent so far, and how many each prompt character has cost, as the provider counts them. */
  let spent = 0;
  let tokensPerChar = 1 / CHARS_PER_TOKEN;
  const promptTokens = (tools: CompletionParams["tools"]): number =>
    Math.ceil(JSON.stringify([messages, tools]).length * tokensPerChar);
  /** What the next call can cost at most: its prompt and a full-length reply. */
  const nextCall = (tools: CompletionParams["tools"]): number =>
    promptTokens(tools) + plan.replyTokens;
  /** Whether that many calls without tools still fit: the answer is one, its retry another. */
  const roomFor = (answers: number): boolean => spent + answers * nextCall([]) <= plan.turnTokens;
  /**
   * Whether a call that may look something up still fits, with the answer and its retry after it.
   * `unbilled` is what the turn is about to be charged on top of `spent`.
   */
  const roomToLookUp = (unbilled = 0): boolean =>
    spent + unbilled + nextCall(deps.tools.defs()) + 2 * nextCall([]) <= plan.turnTokens;
  /** Counts one call's tokens against the turn and the budget. */
  const charge = (usage: Usage): void => {
    deps.onUsage?.(usage);
    spent += usage.promptTokens + usage.completionTokens;
  };
  const retryState = { used: false };
  /*
   * The deliberation retry is its own budget, separate from `retryState`, which covers a call that
   * produced nothing. This covers a call that produced the wrong kind of something — a stream of
   * tokens the stall clock cannot see. One retry per turn: a model that degenerates twice on the
   * same question will not be argued out of it, and no answer beats a third attempt on the visitor's
   * clock.
   */
  let deliberationRetryUsed = false;
  /** One more, for a final round that ends with no text at all — see the answering branch. */
  let emptyRoundRetryUsed = false;
  /** An answer writing a series out row by row is stopped once, for a chart (`listedGrain`). */
  let chartRetryUsed = false;
  let chartRefused = false;

  /**
   * Whether a chart can still take the place of the rows being written, once the stopped call's
   * `cost` is paid: asked for with no room left to draw it, the reader would get neither.
   */
  const chartWouldDo = (listed: PlotGrain, cost: Usage): boolean =>
    !chartRetryUsed &&
    !chartRefused &&
    // Beside a chart of weeks, the months asked for are on the page nowhere else.
    (charts.length === 0 || charts.some((c) => c.grain === listed)) &&
    toolBudget > 0 &&
    messages.at(-1)!.role === "tool" &&
    deps.tools.defs().some((d) => d.function.name === "make_chart") &&
    // The notice is in all three calls to come.
    roomToLookUp(
      cost.promptTokens +
        cost.completionTokens +
        3 * Math.ceil(CHART_INSTEAD_NOTICE.length * tokensPerChar),
    );

  yield { event: "status", data: { state: "thinking" } };

  for (let call = 0; call < MAX_MODEL_CALLS; call++) {
    if (call > 0 && toolBudget > 0 && !roomToLookUp()) {
      toolBudget = 0;
      const last = messages.at(-1)!;
      // In the result, not a message after it: the model continues a trailing instruction's prose.
      if (last.role === "tool") last.content += NO_MORE_LOOKUPS;
    }
    const params: CompletionParams = {
      // Resolved here rather than at import: the model belongs to the host, and a second copy in
      // prompt.ts could send one vendor's id to the other.
      model: deps.model ?? resolveProvider().model,
      messages,
      // Once the budget is spent the model is offered NO tools, which forces prose.
      tools: toolBudget > 0 ? deps.tools.defs() : [],
      maxTokens: plan.replyTokens,
      effort,
    };

    let final: Extract<StreamEvent, { type: "done" }> | null = null;
    let emittedText = false;
    /*
     * The round's raw prose, and whether it has started reading as deliberation.
     *
     * Judged on the raw text because the tells are words, and the sanitiser's job is URLs. Checked
     * incrementally so that once a round has turned, nothing further from it reaches the page; the
     * decision is taken below, where the round's shape (tool call or answer) is known.
     */
    let roundText = "";
    let deliberating = false;
    /** The answer passed `MAX_ANSWER_CHARS`: the rest is read for its usage and not shown. */
    let overlong = false;
    let listing = false;
    /** Asked once a round: the answer cannot turn to yes, and asking measures the whole prompt. */
    let mayChart = true;
    /** Characters received, thinking included: the bill for a call whose usage never came. */
    let received = 0;
    let reasoned = false;
    const sent = promptTokens(params.tools);
    const estimate = (): Usage => ({
      promptTokens: sent,
      completionTokens: Math.ceil(received / CHARS_PER_TOKEN),
      estimated: true,
    });
    // One attempt per pass; only a mid-stream idle runs a second (see the catch).
    for (;;) {
      final = null;
      emittedText = false;
      roundText = "";
      deliberating = false;
      overlong = false;
      received = 0;
      reasoned = false;
      const timed = timer.startCall();
      try {
        for await (const event of callModelOnce(deps, params, signal, retryState)) {
          timed.firstEvent();
          if (event.type === "content") {
            // Before the sanitiser, and never as an event — see `onRawText`.
            deps.onRawText?.(event.text);
            received += event.text.length;
            const text = event.text.slice(0, Math.max(0, MAX_ANSWER_CHARS - roundText.length));
            if (text.length < event.text.length) overlong = true;
            if (text === "") continue;
            roundText += text;
            const listed = mayChart ? listedGrain(roundText, userText) : null;
            if (listed !== null) {
              mayChart = chartWouldDo(listed, estimate());
              listing = mayChart;
              if (listing) break;
            }
            if (!deliberating && readsAsDeliberation(roundText)) deliberating = true;
            const safe = sanitizer.push(text);
            if (safe !== "") {
              if (deliberating) {
                // Known working: to the trail's live line, never to the answer (see `working`).
                yield { event: "working", data: { text: safe } };
              } else {
                emittedText = true;
                yield { event: "delta", data: { text: safe } };
              }
            }
          } else if (event.type === "reasoning") {
            received += event.chars;
            reasoned = true;
            // A heartbeat only: it has already reset the clocks inside `callModelOnce`, and must
            // not stand in for the round's final event.
          } else {
            final = event;
          }
        }
        timed.end(final);
        break;
      } catch (error) {
        timed.end(null);
        // Cut off after it began, or while the host was working on it: billed there, so counted here.
        if (received > 0 || signal.aborted) charge(estimate());
        /*
         * A call that went silent mid-stream is re-run once, on the stall retry's terms: nothing of
         * it is committed, because the answer renders only at `done`. The trail's live line is taken
         * back with a `reset`, the attempt's buffers are dropped, and the same round runs again with
         * the same tools. Shares the stall retry's one-per-turn budget.
         */
        if (error instanceof ModelIdle && !retryState.used && !signal.aborted) {
          retryState.used = true;
          if (emittedText) yield { event: "reset", data: {} };
          sanitizer = new StreamSanitizer();
          yield { event: "status", data: { state: "thinking" } };
          continue;
        }
        /*
         * Any other round cut off mid-stream (the wall clock fired, the idle retry was already spent,
         * or the visitor left) never reaches the answering-round check below. Its prose is the last
         * thing the reader sees, so it is judged the same way: if it reads as deliberation (e.g. the
         * preamble to a tool call that was never made), the page is told to take it back and the
         * visitor gets the console's honest "did not answer". Prose that reads as a genuine partial
         * answer is left standing — a partial answer is never reported as no answer. `deliberating`
         * is cumulative over the round, so it also covers prose that began as an answer and turned,
         * after deltas reached the page.
         *
         * Yielded before the rethrow: the route's catch still writes its error event afterwards, and
         * the client reconciles both.
         */
        if (emittedText && deliberating) {
          yield { event: "reset", data: {} };
        }
        throw error;
      }
    }
    charge(final?.usage ?? estimate());
    if (listing) {
      chartRetryUsed = true;
      sanitizer = new StreamSanitizer();
      // Whatever was drawn: rows taken for working are on the trail's live line, not in the answer.
      yield { event: "reset", data: {} };
      // In the result, for the reason `NO_MORE_LOOKUPS` is.
      messages.at(-1)!.content += CHART_INSTEAD_NOTICE;
      yield { event: "status", data: { state: "thinking" } };
      continue;
    }
    if (final?.usage != null && final.usage.promptTokens > 0) {
      tokensPerChar *= final.usage.promptTokens / sent;
    }

    // The reply limit can cut a call in half. That one is not run, nor shown to the model again.
    const cutOff = final?.finishReason === "length";
    const toolCalls = (final?.toolCalls ?? []).filter((c) => !cutOff || isJson(c.arguments));
    const lostCall = toolCalls.length < (final?.toolCalls.length ?? 0);
    if (lostCall) {
      thinkingOverran = true;
      effort = plan.floor;
    }

    if (final === null || toolCalls.length === 0) {
      /*
       * An empty answering round is re-asked once, with the tool results kept. So is one whose lookup
       * was cut in half, and an answer cut short because thinking had used up the reply.
       *
       * A final model call can return zero tokens after every lookup succeeded — invisible to both
       * silence clocks because the call ended. Asking again costs one model call and no tool calls
       * (tools are stripped: the round had everything and wrote nothing), or, when the reply went
       * on thinking alone, a call that thinks less. Its own budget, separate from
       * the transport and deliberation retries, so one turn cannot spend three extra calls.
       */
      const nothing = roundText.trim() === "" || lostCall;
      const thoughtTooLong = cutOff && reasoned && !overlong && effort !== plan.floor;
      const retry = !emptyRoundRetryUsed && roomFor(1);
      if (final !== null && (nothing || (thoughtTooLong && retry))) {
        if (roundText !== "") sanitizer = new StreamSanitizer();
        if (emittedText) yield { event: "reset", data: {} };
        if (retry) {
          emptyRoundRetryUsed = true;
          if (cutOff) {
            // It thought until the reply ran out, so it may still need its lookups: the tools stay
            // and the thinking goes.
            thinkingOverran = true;
            effort = plan.floor;
          } else {
            toolBudget = 0;
          }
          yield { event: "status", data: { state: "thinking" } };
          continue;
        }
        // Twice empty: close in our own words rather than in silence, as the degenerate-twice path does.
        yield* unansweredEnding(dedupeSources(endpoints));
        return;
      }
      /*
       * Working at the top of the answer is split off, not discarded with it.
       *
       * Models often write a line of working above a complete, correct answer. Discarding the whole round
       * for that head would throw away a good answer, and the retry may come back worse. So the round is
       * first tried as working + answer, by content: the working goes to the trail as a `narration` row,
       * and only the body is published. `splitLeadingWorking` refuses the shapes the guard exists for (a
       * long head, a mid-answer correction, no real body), which still fall through to discard-and-retry.
       * The body is held to the other two checks itself: a preamble naming a tool is what the trail is
       * for; an answer naming one is still a leak.
       */
      const split = deliberating ? splitLeadingWorking(roundText) : null;
      if (
        split !== null &&
        !namesOurMachinery(split.answer, apiAnswer) &&
        !looksLikeToolCallMarkup(split.answer)
      ) {
        // Deltas stopped at the tell, so the page may hold the head's first words: take them back.
        sanitizer = new StreamSanitizer();
        if (emittedText) yield { event: "reset", data: {} };
        const narration = narrationText(split.working);
        if (narration !== "") yield { event: "narration", data: { text: narration } };
        // The raw observer already saw the whole round, and the eval runner clears its raw accumulator on
        // `narration`, so the body is re-supplied as the raw text that is the answer. Production passes no
        // observer.
        deps.onRawText?.(split.answer);
        const body = sanitizer.push(split.answer) + sanitizer.flush();
        yield* finishTurn(
          body,
          endpoints,
          answeredStopReason(final, overlong),
          charts,
          exports,
          tablesToShow(tables, attached),
          cardsToShow(cards),
        );
        return;
      }
      /*
       * The answering round, and the only place `readsAsDeliberation` is consulted (see its comment for
       * why that scoping is what makes it safe). A round with no tool calls has nothing left to look up,
       * so "let me check" there is not preamble.
       *
       * A round that deliberates, names our machinery or emits tool-call markup is discarded whole and
       * re-asked, never edited: a false positive costs one model call, a true positive costs the visitor
       * nothing. `deliberating` is decided while streaming; the machinery check runs here because it is
       * about the finished text — a tool name can appear in the last clause. The reasons share one retry
       * because a round that is both is one bad round, and two retries would double the worst case.
       */
      const leaksMachinery = namesOurMachinery(roundText, apiAnswer);
      // A round that emitted its own tool-call scaffolding produced no answer at all — the most
      // clear-cut of the three, and invisible to the sanitiser because the markers are not tags.
      const emittedMarkup = looksLikeToolCallMarkup(roundText);
      if (deliberating || leaksMachinery || emittedMarkup) {
        // Same two conditions as the tool-call branch below: the buffer is always dropped, and `reset` is
        // emitted only if the page actually drew something to take back.
        sanitizer = new StreamSanitizer();
        if (emittedText) yield { event: "reset", data: {} };
        if (!deliberationRetryUsed && roomFor(1)) {
          deliberationRetryUsed = true;
          /*
           * Inserted into the system block, never appended, and the position decides whether the retry
           * helps. As the last message before the model's turn, a system notice reads as something to keep
           * writing: the model continues it with invented instruction-shaped prose instead of answering.
           * After the prompt and the calendar it is part of the standing instructions. It costs the cached
           * prefix only on a retry, a turn already paying for an extra model call.
           */
          messages.splice(systemMessageCount, 0, {
            role: "system",
            content: deliberating ? DELIBERATION_RETRY_NOTICE : MACHINERY_RETRY_NOTICE,
          });
          // No tools on the retry: the round already had everything it needed and answered badly, so the
          // only thing left is to write prose.
          toolBudget = 0;
          yield { event: "status", data: { state: "thinking" } };
          continue;
        }
        /*
         * Twice: the model's own words are unusable, so the turn closes in ours.
         *
         * Silence is the wrong ending. A capability gap makes the model flail, the flailing trips these
         * guards, and an empty reply would turn a reportable limit ("it said it cannot do X") into
         * something that reads as an outage, so the visitor retries forever and never learns the limit.
         * An unanswered turn is our own failure and is named as one.
         *
         * Deterministic, never a third model call: two failed rounds are the evidence that asking again is
         * not the fix. It states no figure, and it names the reader-facing pages consulted, never a tool
         * or a path.
         */
        yield* unansweredEnding(dedupeSources(endpoints));
        return;
      }
      yield* finishTurn(
        sanitizer.flush(),
        endpoints,
        answeredStopReason(final, overlong),
        charts,
        exports,
        tablesToShow(tables, attached),
        cardsToShow(cards),
      );
      return;
    }

    /*
     * Prose before a tool call is preamble, not answer. Two conditions, and they are not the same:
     *
     *   - Any prose at all means the sanitiser must be recreated: it holds back the trailing
     *     non-whitespace run, which would otherwise be emitted as the first characters of the next
     *     round. The deliberation guard can suppress a round's deltas entirely, so prose can exist
     *     with nothing drawn; keying this on `emittedText` would leak the buffer.
     *   - Something actually drawn is what needs taking back, so `reset` is keyed on that.
     */
    if (roundText !== "") sanitizer = new StreamSanitizer();
    if (emittedText) yield { event: "reset", data: {} };
    /*
     * The preamble the reset just took out of the answer goes to the trail instead, through
     * `narrationText`. Here rather than while streaming, because this is the first point the round is
     * known to be preamble; regardless of `deliberating`, because deliberation-shaped prose is what a
     * thinking trail exists to show. One per round, before the first `looking-up` status, so the trail
     * reads: working, then the step.
     */
    if (roundText !== "") {
      const narration = narrationText(roundText);
      if (narration !== "") yield { event: "narration", data: { text: narration } };
    }

    // Echo the assistant's tool_calls message back, per the chat-completions contract.
    messages.push({
      role: "assistant",
      content: null,
      tool_calls: toolCalls.map((c) => ({
        id: c.id,
        type: "function" as const,
        function: { name: c.name, arguments: c.arguments },
      })),
    });

    if (signal.aborted) return;
    /*
     * The round's calls, answered together.
     *
     * A model that needs several independent figures asks for them in one round, and each answer is
     * an in-process read, so they are dispatched at once rather than one after another. Everything a
     * reader or the model can observe keeps the order the calls were made in: the statuses are
     * emitted first, in order, and the tool messages are appended in order once all have answered.
     *
     * Three things stay sequential, because each depends on what came before it:
     *  - the per-turn budget, decided in order before anything runs, so the 16th call of a turn is
     *    refused exactly as it was;
     *  - `make_chart`, `make_table` and `export_data`, run one after another in their own lane, because their caps
     *    count what was actually drawn and a refused chart draws nothing;
     *  - and an identical call repeated in the same round is read once and its answer given to both
     *    ids (each still spends its share of the budget, as before).
     *
     * At most `MAX_CONCURRENT_LOOKUPS` reads run at once, the lane's included, because some answer
     * from uncached queries on the database the explorer itself depends on.
     */
    const pending: Promise<ToolResult>[] = [];
    const readOnce = new Map<string, Promise<ToolResult>>();
    const limit = concurrencyLimit(MAX_CONCURRENT_LOOKUPS);
    let lane: Promise<unknown> = Promise.resolve();
    for (const toolCall of toolCalls) {
      // The visitor may leave at any status yielded below; stop emitting and starting reads then.
      if (signal.aborted) return;
      if (toolBudget <= 0) {
        pending.push(Promise.resolve(TOOL_BUDGET_EXHAUSTED));
        continue;
      }
      toolBudget--;
      // Before the dispatch, so the subject is on screen while the fetch is in flight. The arguments are
      // the model's, so `describeToolCall` sanitises them; the key is omitted when there is no subject,
      // since an empty string and an absent one read alike to a consumer.
      const detail = describeToolCall(toolCall.name, toolCall.arguments);
      yield {
        event: "status",
        data: {
          state: "looking-up",
          tool: toolCall.name,
          ...(detail === null ? {} : { detail }),
        },
      };
      if (toolCall.name === "site_guide") apiAnswer = true;
      // Checked again when the slot frees: a read queued behind the cap must not start for a turn
      // the visitor has already left.
      const read = () =>
        signal.aborted
          ? Promise.resolve(TURN_ABANDONED)
          : timer.tool(toolCall.name, () =>
              deps.tools.dispatch(toolCall.name, toolCall.arguments, userText),
            );
      if (LANE_TOOLS.has(toolCall.name)) {
        const next = lane.then(async (): Promise<ToolResult> => {
          // An answer carries at most two charts; a third is refused before anything is read, and
          // said so, rather than drawn and silently dropped.
          if (toolCall.name === "make_chart" && charts.length >= MAX_CHARTS_PER_ANSWER) {
            return refusalResult({
              reason: "chart-limit",
              message: `this answer already shows ${MAX_CHARTS_PER_ANSWER} charts, the most one answer carries — answer with them`,
            });
          }
          if (toolCall.name === "make_table" && tables.length >= MAX_TABLES_PER_ANSWER) {
            return tableRefusalResult({
              reason: "table-limit",
              message: `this answer already shows ${MAX_TABLES_PER_ANSWER} tables, the most one answer carries — answer with them`,
            });
          }
          // The same for files: two per answer, the third refused before anything is read.
          if (toolCall.name === "export_data" && exports.length >= MAX_EXPORTS_PER_ANSWER) {
            return exportRefusalResult({
              reason: "export-limit",
              message: `this answer already offers ${MAX_EXPORTS_PER_ANSWER} files, the most one answer carries — answer with them`,
            });
          }
          const result = await limit(read);
          // The same chart asked twice, however it was spelled, is shown once.
          const drawn = result.chart;
          if (toolCall.name === "make_chart" && drawn === undefined) chartRefused = true;
          if (drawn !== undefined && !charts.some((c) => chartKey(c) === chartKey(drawn))) {
            charts.push(drawn);
          }
          const shown = result.table;
          if (shown !== undefined && !tables.some((t) => tableKey(t) === tableKey(shown))) {
            tables.push(shown);
          }
          // And the same file: one card per call it names.
          const offered = result.export;
          if (offered !== undefined && !exports.some((e) => exportKey(e) === exportKey(offered))) {
            exports.push(offered);
          }
          return result;
        });
        lane = next.catch(() => {});
        pending.push(next);
        continue;
      }
      const key = `${toolCall.name}\u0000${toolCall.arguments}`;
      const known = readOnce.get(key);
      const result = known ?? limit(read);
      // Marked handled at once: if the visitor leaves at one of the statuses above, `Promise.all`
      // below is never reached, and a read that then rejects must not become an unhandled rejection.
      result.catch(() => {});
      readOnce.set(key, result);
      pending.push(result);
    }
    // A read that throws fails the turn, as one did when they ran in turn; the others are left to
    // settle unobserved.
    const results = await untilAborted(Promise.all(pending), signal);
    // The turn's clock may have run out while the round was being read.
    if (results === undefined || signal.aborted) return;
    const held: ShownTable[] = [];
    const earlier = [...cards];
    final.toolCalls.forEach((toolCall, i) => {
      const append = (result: ToolResult) =>
        messages.push({ role: "tool", tool_call_id: toolCall.id, content: result.content });
      let result = results[i]!;
      append(result);
      if (!roomFor(2)) {
        messages.pop();
        result = RESULT_TOO_LARGE;
        append(result);
      }
      // Only from a result the model read: one left out was never told of its table.
      held.push(...(result.attachedTables ?? []));
      if (deps.cards === true && result.attachedCard !== undefined) cards.push(result.attachedCard);
      endpoints.push(...result.endpoints);
    });
    attached.push(held);
    const aboutCards = roundCardNote(earlier, cards);
    const last = messages[messages.length - 1];
    if (aboutCards !== null && last?.role === "tool") {
      messages[messages.length - 1] = { ...last, content: `${last.content}\n\n${aboutCards}` };
    }
    toolRounds++;
    // What a question needs shows in its lookups, not its wording: several of them, or a second
    // round, is what `auto` thinks harder about.
    if (!thinkingOverran && (toolRounds > 1 || final.toolCalls.length >= MANY_LOOKUPS)) {
      effort = plan.deeper;
    }

    /*
     * The round is over and the model is about to read what came back, so say so.
     *
     * One per round, after every tool in it: the results arrive in one message list and produce one
     * next model call, so a status per tool would claim round-trips that did not happen. At the end of
     * the loop body so the answering round (which returns from the `toolCalls.length === 0` branch)
     * never gets a trailing "thinking" that would leave the trail's last step open.
     *
     * The same `thinking` state rather than a new wire value: it is the same fact (a model call is about
     * to be made), and an older console renders a plainer row instead of an unknown one.
     *
     * It is a fact about our execution, never the model's reasoning, which the client reduces to a
     * heartbeat so that none of it can be published as the answer.
     */
    yield { event: "status", data: { state: "thinking" } };
  }

  // A model that keeps demanding tools it no longer has. Stop it rather than loop.
  yield* finishTurn(
    sanitizer.flush(),
    endpoints,
    "tool-limit",
    charts,
    exports,
    tablesToShow(tables, attached),
    cardsToShow(cards),
  );
}

type StopReason = Extract<AgentEvent, { event: "done" }>["data"]["stopReason"];

/** How an answering round ended: cut by the output cap or the answer's own, or finished. */
function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function answeredStopReason(
  final: Extract<StreamEvent, { type: "done" }> | null,
  overlong: boolean,
): StopReason {
  return overlong || final?.finishReason === "length" ? "length" : "complete";
}

/**
 * The end of every answered turn: the answer's last text, its cards, its tables, its charts, its
 * files, its sources, then `done`.
 */
function* finishTurn(
  tail: string,
  endpoints: readonly string[],
  stopReason: StopReason,
  charts: readonly PlottedChart[],
  exports: readonly DataExportCard[],
  tables: readonly ShownTable[],
  cards: readonly EntityCard[],
): Generator<AgentEvent> {
  if (tail !== "") yield { event: "delta", data: { text: tail } };
  for (const card of cards) yield { event: "card", data: card };
  for (const table of tables) yield { event: "table", data: table };
  for (const chart of charts) yield { event: "chart", data: chart };
  for (const file of exports) yield { event: "export", data: file };
  yield { event: "sources", data: { sources: dedupeSources(endpoints) } };
  yield { event: "done", data: { stopReason } };
}

/**
 * "a", "a and b", "a, b and c" — a list for one sentence of our own prose. The unanswered-turn
 * closing is the one piece of text on this surface the model did not write, so it has to read like
 * a sentence rather than a joined array.
 */
function listPhrase(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** One source per PAGE, first label wins — two endpoints about one tx are one citation. */
function dedupeSources(endpoints: readonly string[]): SourceLink[] {
  const byHref = new Map<string, SourceLink>();
  for (const endpoint of endpoints) {
    const link = sourceLinkFor(endpoint);
    if (link !== null && !byHref.has(link.href)) byHref.set(link.href, link);
  }
  return [...byHref.values()];
}
