/**
 * The models Zeno can answer with, and how hard each may be asked to think. The browser sends these
 * ids, the API refuses any that is not offered, and the ask box draws the same list, so the two
 * sides cannot offer different things.
 */

export type AgentModelId = "deepseek" | "glm" | "kimi";

/** `auto` is ours: the agent chooses per question. The others are the model host's own words. */
export type AgentEffort = "auto" | "low" | "high" | "xhigh" | "max";

export interface AgentModel {
  id: AgentModelId;
  /** The full release name, as the maker writes it. */
  name: string;
  /** For a narrow box. */
  shortName: string;
  /** The efforts this model accepts, in rising order. */
  efforts: readonly AgentEffort[];
}

export const AGENT_MODELS: readonly AgentModel[] = [
  {
    id: "deepseek",
    name: "DeepSeek V4.1 Flash",
    shortName: "DeepSeek",
    efforts: ["auto", "low", "high", "xhigh", "max"],
  },
  { id: "glm", name: "GLM-5.3", shortName: "GLM-5.3", efforts: ["auto", "low", "high", "max"] },
  {
    id: "kimi",
    name: "Kimi K3.1 Pro",
    shortName: "Kimi",
    efforts: ["auto", "low", "high", "max"],
  },
];

/** What a reader may ask for today. With one model there is nothing to pick, so it is only named. */
export const OFFERED_AGENT_MODELS: readonly AgentModel[] = AGENT_MODELS.filter(
  (model) => model.id === "deepseek",
);

export const DEFAULT_AGENT_MODEL: AgentModelId = "deepseek";
export const DEFAULT_AGENT_EFFORT: AgentEffort = "auto";

/** The listed model with this id, or undefined for anything else, whatever its type. */
export function findAgentModel(id: unknown): AgentModel | undefined {
  return AGENT_MODELS.find((model) => model.id === id);
}

export function agentModel(id: AgentModelId): AgentModel {
  return findAgentModel(id)!;
}

/** Whether `effort` is one this model accepts. */
export function acceptsEffort(model: AgentModel, effort: unknown): effort is AgentEffort {
  return (model.efforts as readonly unknown[]).includes(effort);
}

/** The effort to keep when the reader changes model: the same one, or `high` where it is missing. */
export function effortAfterSwitch(model: AgentModel, effort: AgentEffort): AgentEffort {
  return acceptsEffort(model, effort) ? effort : "high";
}
