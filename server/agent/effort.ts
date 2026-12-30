import type { AgentEffort, AgentModelId } from "@/domain";

/**
 * How hard the model thinks on each call of a turn, and what that turn may spend.
 *
 * Hidden thinking counts against the reply limit, so one limit cannot serve every effort: sized for
 * prose, a long think uses it all and the reply comes back empty; sized for a long think, a quick
 * question could spend many times what it needs.
 */

/** What goes on the wire. `none` turns thinking off, where the model allows it. */
export type WireEffort = "none" | "low" | "high" | "xhigh" | "max";

/**
 * Per model call, not per turn, and usually only the last call of a turn is prose.
 *
 * This is the limit without long thinking, so it is also the size of the longest answer
 * (`MAX_ANSWER_CHARS` in `loop.ts`), and the caps on what the browser may send back are derived
 * from it. A cut-off answer is worse than a long one: the last thing a grounded answer says is
 * often a refusal, and a half-stated refusal reads as a hedge.
 */
export const MAX_OUTPUT_TOKENS = 4_000;

/**
 * The most tokens one turn may spend, over all its model calls. The prompt and tool definitions
 * alone are about 31,000 on every call, and turns average about 80,000; this leaves room for four
 * rounds of ordinary lookups, or three with a long series among them, before the answer. When
 * another round would not leave enough for the answer and one retry of it, the model is offered no
 * more tools and told to answer with what it has.
 */
export const TURN_TOKEN_CEILING = 200_000;

/** The same with long thinking, whose replies are larger and must still leave room for tools. */
export const THINKING_TURN_TOKEN_CEILING = 400_000;

interface EffortLimits {
  replyTokens: number;
  turnTokens: number;
}

/** Each reply limit is over three times the longest reply measured at that effort. */
const LIMITS: Record<WireEffort, EffortLimits> = {
  none: { replyTokens: MAX_OUTPUT_TOKENS, turnTokens: TURN_TOKEN_CEILING },
  low: { replyTokens: MAX_OUTPUT_TOKENS, turnTokens: TURN_TOKEN_CEILING },
  high: { replyTokens: 8_000, turnTokens: THINKING_TURN_TOKEN_CEILING },
  xhigh: { replyTokens: 16_000, turnTokens: THINKING_TURN_TOKEN_CEILING },
  max: { replyTokens: 32_000, turnTokens: THINKING_TURN_TOKEN_CEILING },
};

export interface EffortPlan extends EffortLimits {
  start: WireEffort;
  /** Taken up once the question proves to need several lookups; equal to `start` unless `auto`. */
  deeper: WireEffort;
  /** The least this model can think: what a reply lost to thinking is asked again with. */
  floor: WireEffort;
}

/** GLM and Kimi cannot turn thinking off; `low` is their least. */
const FLOOR: Record<AgentModelId, WireEffort> = { deepseek: "none", glm: "low", kimi: "low" };

export function effortPlan(model: AgentModelId, effort: AgentEffort): EffortPlan {
  const floor = FLOOR[model];
  if (effort === "auto") return { start: floor, deeper: "high", floor, ...LIMITS.high };
  return { start: effort, deeper: effort, floor, ...LIMITS[effort] };
}

/** A turn that names no effort: no thinking, the ordinary limits. */
export const PLAIN_PLAN: EffortPlan = {
  start: "none",
  deeper: "none",
  floor: "none",
  ...LIMITS.none,
};

/** Efforts whose turns run long enough that a few of them could hold every slot. */
export const isSlowEffort = (effort: AgentEffort): boolean =>
  effort === "xhigh" || effort === "max";
