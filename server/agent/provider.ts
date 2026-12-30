/**
 * Which inference host the agent talks to, and what its request body may contain.
 *
 * The hosts disagree about the body in ways that fail silently, so each body is built separately:
 *
 *   · NEAR AI answers HTTP 200 to every unknown field and honours none of it (`provider`,
 *     `reasoning`, `usage`, `chat_template_kwargs`). Sending OpenRouter's
 *     `provider: { zdr, data_collection }` there would leave `/privacy` promising guarantees
 *     that are not on the wire. A field goes in a body only where the host acts on it.
 *   · `usage: { include: true }` yields no usage block on a NEAR stream; the OpenAI spelling
 *     `stream_options: { include_usage: true }` does. The daily budget is metered from that
 *     block, so the wrong spelling meters zero and leaves a keyless paid endpoint unmetered.
 *   · Some models reason by default and stream it as `reasoning_content`, which
 *     `parseSseStream` turns into a text-free heartbeat so a long think does not read as a
 *     stalled call and none of it reaches the answer. `chat_template_kwargs:
 *     { enable_thinking: false }` is not used: the model then writes its thinking into
 *     `content` behind a literal `</think>`, leaking it into the answer.
 *   · Tinfoil streams thinking as `reasoning`, counts it in `max_tokens`, and refuses an effort it
 *     does not know with a 400.
 *
 * The default is Tinfoil, the one host that serves every model a reader can pick. The others stay
 * as a way back, one env var away (`AGENT_INFERENCE_PROVIDER`), and answer with the default model
 * alone. `/privacy` names the host, so the site changes with it.
 */

import { DEFAULT_AGENT_MODEL, type AgentModelId } from "@/domain";

export type ProviderId = "openrouter" | "near-ai" | "tinfoil";

export interface InferenceProvider {
  id: ProviderId;
  baseUrl: string;
  /**
   * The model id this host serves the agent from.
   *
   * A dated snapshot where the host publishes one, so the model cannot change beneath the eval
   * corpus; an undated alias can re-point at any time.
   */
  model: string;
  /** The host's ids for the other models a reader may pick; absent where it serves only `model`. */
  otherModels?: Partial<Record<AgentModelId, string>>;
  /** The env var holding this host's key. Named per host so one cannot authenticate at the other. */
  keyEnv: string;
  /** Human names for `/privacy` and `/ai-agent`; the frontend keeps its own copy in `src/lib/agent.ts`. */
  routerLabel: string;
  modelLabel: string;
}

export const PROVIDERS: Record<ProviderId, InferenceProvider> = {
  openrouter: {
    id: "openrouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "deepseek/deepseek-v4-pro-0813",
    keyEnv: "OPENROUTER_API_KEY",
    routerLabel: "OpenRouter",
    modelLabel: "DeepSeek V4 Pro",
  },
  "near-ai": {
    id: "near-ai",
    baseUrl: "https://cloud-api.near.ai/v1",
    // Attested: served from NEAR AI's own TEE infrastructure, with a signed attestation report per
    // model (`/v1/attestation/report`). Measured on 2026-10-29 against the unattested V4.1 Flash it replaces:
    // first token in about 0.2 s instead of 1-2 s, same usage block, token cap and tool calls. A
    // hosted model's speed is a property of its host on the day it is measured, so re-measure
    // before switching.
    model: "deepseek-ai/DeepSeek-V4.1-Flash-1017",
    keyEnv: "NEAR_AI_API_KEY",
    routerLabel: "NEAR AI Cloud",
    modelLabel: "DeepSeek V4.1 Flash 1017",
  },
  tinfoil: {
    id: "tinfoil",
    // Reached only through `AttestedHost`, which verifies the enclave and takes the address from it;
    // recorded here for the reader.
    baseUrl: "https://inference.tinfoil.sh/v1",
    // Measured on 2026-12-30 against the NEAR deployment above, 36 questions asked twice: a median
    // of 2.7 s an answer instead of 6.6 s, and no more wrong answers over the eval corpus.
    model: "deepseek-v4-1-flash-1214",
    otherModels: { glm: "glm-5-3", kimi: "kimi-k3-1-pro" },
    keyEnv: "TINFOIL_API_KEY",
    routerLabel: "Tinfoil",
    modelLabel: "DeepSeek V4.1 Flash",
  },
};

/** The host's id for a model, or null when it does not serve it. */
export function modelIdFor(provider: InferenceProvider, model: AgentModelId): string | null {
  if (model === DEFAULT_AGENT_MODEL) return provider.model;
  return provider.otherModels?.[model] ?? null;
}

/**
 * Resolve the active provider from the environment.
 *
 * An unrecognised value throws rather than falling back: a typo that silently kept the old host
 * would send one host's key to the other and 401 every question, which reads as an outage.
 */
export function resolveProvider(
  env: Record<string, string | undefined> = process.env,
): InferenceProvider {
  const raw = env.AGENT_INFERENCE_PROVIDER;
  if (raw === undefined || raw === "") return PROVIDERS.tinfoil;
  const provider = PROVIDERS[raw as ProviderId] as InferenceProvider | undefined;
  if (provider === undefined) {
    throw new Error(
      `AGENT_INFERENCE_PROVIDER="${raw}" is not a provider — expected one of ${Object.keys(PROVIDERS).join(", ")}`,
    );
  }
  return provider;
}
