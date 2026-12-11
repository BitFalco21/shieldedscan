import type { UpgradeNetwork } from "@/domain";
import { parseNetworkEnv } from "./entrypoint";

/**
 * The chain this process reads, for the consensus rules that differ by network and height
 * (`nu8ActiveAt`, `fdldfFallbackZat`). Read once from `ZCASH_NETWORK`, the same flag the API's
 * config parses, so a module that only needs the rule does not have to import the API's whole
 * configuration.
 */
export const CHAIN_NETWORK: UpgradeNetwork = parseNetworkEnv();
