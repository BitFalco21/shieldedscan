import type { AgentModelId } from "@/domain";
import { DAY_SECONDS } from "@/domain/time";
import { TURN_RESERVE_TOKENS } from "./budget";

/**
 * The share of the daily token budget each dearer model may use. A GLM question costs over ten
 * times a DeepSeek one and a Kimi question over twenty, so either could spend the day's money while
 * the token budget looked healthy.
 */
const SHARE: Partial<Record<AgentModelId, number>> = { glm: 0.1, kimi: 0.05 };

/**
 * A leaky bucket per dearer model, inside the budget every turn is counted against
 * (`budget.ts`). A model whose share is spent rests alone; the default model has no share of its
 * own and keeps answering.
 *
 * Held in memory: a restart refills these, and the budget in Postgres still bounds the whole.
 */
export class ModelAllowance {
  readonly #dailyTokenBudget: number;
  readonly #buckets = new Map<AgentModelId, { level: number; at: number }>();

  constructor(dailyTokenBudget: number) {
    this.#dailyTokenBudget = dailyTokenBudget;
  }

  /** Seconds until this model may take a turn; 0 when it may now. */
  waitSeconds(model: AgentModelId, nowMs: number): number {
    const daily = this.#daily(model);
    if (daily === null) return 0;
    const missing = Math.min(TURN_RESERVE_TOKENS, daily / 10) - this.#level(model, daily, nowMs);
    return missing <= 0 ? 0 : Math.max(1, Math.ceil(missing / (daily / DAY_SECONDS)));
  }

  record(model: AgentModelId, nowMs: number, tokens: number): void {
    const daily = this.#daily(model);
    if (daily === null) return;
    const level = this.#level(model, daily, nowMs) - Math.max(0, tokens);
    this.#buckets.set(model, { level, at: nowMs });
  }

  #daily(model: AgentModelId): number | null {
    const share = SHARE[model];
    return share === undefined ? null : this.#dailyTokenBudget * share;
  }

  #level(model: AgentModelId, daily: number, nowMs: number): number {
    const bucket = this.#buckets.get(model);
    if (bucket === undefined) return daily;
    const refilled = (Math.max(0, nowMs - bucket.at) / 1000) * (daily / DAY_SECONDS);
    return Math.min(daily, bucket.level + refilled);
  }
}
