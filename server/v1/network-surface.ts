import type { Context, Next } from "hono";
import { zcashAddressNetwork, type UpgradeNetwork } from "@/domain";
import { TESTNET_ENDPOINTS } from "@/api-catalogue/testnet";
import { API_URL } from "@/lib/network";
import { errorBody, setCache } from "./http";
import { ParamError } from "./params";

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
