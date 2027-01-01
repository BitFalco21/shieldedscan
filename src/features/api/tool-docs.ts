import { isTestnet, MAINNET_SITE_URL } from "@/lib/network";

/** The tools read mainnet, and testnet's own reference lacks most of their endpoints. */
export const TOOL_DOCS = isTestnet ? `${MAINNET_SITE_URL}/api-docs` : "/api-docs";
