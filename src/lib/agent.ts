import { OFFERED_AGENT_MODELS } from "@/domain/agent-models";
import { isTestnet } from "./network";

/**
 * The AI agent's single feature flag. Nothing else in `src/` reads
 * `NEXT_PUBLIC_AGENT_ENABLED`; it gates the route, the nav entry, the sitemap path and the
 * agent's data flow on `/privacy`.
 *
 * Absent means off. The value is set per deploy context in `netlify.toml`, never in the
 * Netlify dashboard, where an unscoped variable applies to every context. The API has its own
 * independent `AGENT_ENABLED`, so page and endpoint are switched on separately.
 *
 * Mainnet only: the testnet site builds in the same production context, so the flag alone
 * would turn the agent on there too, and the agent answers from `apiBaseUrl`, which is the
 * mainnet API on both deployments. Testnet would then serve mainnet figures under testnet
 * chrome.
 */
export const isAgentEnabled = process.env.NEXT_PUBLIC_AGENT_ENABLED === "1" && !isTestnet;

/** Where the browser POSTs a question. The keyless /v1 host, already in `connect-src`. */
export const agentAskUrl = (apiBaseUrl: string): string => `${apiBaseUrl}/agent/ask`;

/**
 * The company whose enclaves run the models, named on the page and on `/privacy` so a visitor knows
 * a question leaves for a third party before they type it. The models themselves are
 * `OFFERED_AGENT_MODELS`.
 *
 * Edit together with `server/agent/provider.ts`, which is what is actually on the wire: the
 * frontend cannot import from `server/`, so this is a second copy by necessity, and naming the
 * wrong company would be a false privacy claim. So would the enclave wording around it, were the
 * models ever moved to a host that proves nothing.
 */
export const AGENT_HOST_NAME = "Tinfoil";

/** The offered models as a phrase, "A" or "A, B or C", with each name passed through `mark`. */
export const agentModelNames = (mark: (name: string) => string = (name) => name): string =>
  new Intl.ListFormat("en", { type: "disjunction" })
    .format(OFFERED_AGENT_MODELS.map((model) => mark(model.name)))
    .replace(/, or /, " or ");
