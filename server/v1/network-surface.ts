import type { Context, Next } from "hono";
import { zcashAddressNetwork, type UpgradeNetwork } from "@/domain";
import { API_URL } from "@/lib/network";
import { errorBody, setCache } from "./http";
import { ParamError } from "./params";

/**
 * What `/v1` serves on testnet. A list of what is served, not of what is left out: an endpoint added
 * later stays absent there until somebody has checked it on that chain. Absent, for example, are the
 * prices, swaps and labels, which exist on mainnet only, and every read of a table that no job fills on
 * testnet, where an empty answer would read as a fact about the chain. The reorg log is absent
 * too: it records what our node saw, which has not been checked on that chain.
 */
const TESTNET_ENDPOINTS: readonly string[] = [
  "/v1",
  "/v1/status",
  "/v1/supply",
  "/v1/supply/circulating",
  "/v1/post-quantum",
  "/v1/chain",
  "/v1/blocks",
  "/v1/blocks/{heightOrHash}",
  "/v1/blocks/{heightOrHash}/transactions",
  "/v1/addresses/{address}",
  "/v1/addresses/{address}/transactions",
  "/v1/addresses/{address}/unspent",
  "/v1/search",
  "/v1/transactions",
  "/v1/transactions/{txid}",
  "/v1/transactions/{txid}/privacy",
  "/v1/mempool/summary",
  "/v1/mempool/transactions",
  "/v1/analytics/monthly",
  "/v1/analytics/pools",
  "/v1/analytics/network",
  "/v1/analytics/fees",
];

const TESTNET_PATHS = TESTNET_ENDPOINTS.map(
  (template) => new RegExp(`^${template.replace(/\{[^}]+\}/g, "[^/]+")}$`),
);

/** Whether an endpoint, written as the descriptor writes it (`/v1/blocks/{heightOrHash}`), is served. */
export const servedOn = (network: UpgradeNetwork, template: string): boolean =>
  network === "mainnet" || TESTNET_ENDPOINTS.includes(template);

/** Answers 404 for what this network does not serve. */
export function networkSurface(network: UpgradeNetwork) {
  return async (c: Context, next: Next) => {
    if (network === "mainnet" || TESTNET_PATHS.some((path) => path.test(c.req.path))) return next();
    setCache(c, "rejection");
    return c.json(
      errorBody(c, "not_found", "no such endpoint on testnet — GET /v1 lists what exists"),
      404,
    );
  };
}

/**
 * Refuses the other network's public address: "no such address", or an empty history, would read as
 * "never used". A shielded one passes, since what we say of it holds on either network.
 */
export function refuseOtherNetwork(address: string, network: UpgradeNetwork): void {
  const of = zcashAddressNetwork(address);
  if (of === null || of === network) return;
  throw new ParamError(
    "invalid_parameter",
    `this is a ${of} address and this API reads ${network}; ask ${API_URL[of]}`,
    "rejection",
  );
}
