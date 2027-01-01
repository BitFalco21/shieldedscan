import { ONION_API_URL } from "@/lib/onion";
import { isTestnet } from "@/lib/network";
import { apiBaseUrl, isOnion, PUBLIC_API_URL } from "@/lib/site";

/** The public API host every documented path, curl line and code example is built on. */
export const API_BASE_URL = apiBaseUrl;

/**
 * The start of every documented curl line. An onion address resolves only inside Tor, and curl
 * refuses one without a proxy, so there the line names Tor's usual local port.
 */
export const CURL = isOnion ? "curl --proxy socks5h://127.0.0.1:9050" : "curl";

/** Where a WebSocket to the public API is opened. */
export const WEBSOCKET_BASE_URL = API_BASE_URL.replace(/^http/, "ws");

/** The start of the documented WebSocket line; the onion one goes through Tor's usual local port. */
export const WEBSOCKET_CLIENT = isOnion ? "websocat --socks5 127.0.0.1:9050" : "npx wscat -c";

/**
 * The MCP server's address to paste into an assistant: never the onion one, because assistants
 * connect from their own servers or without a Tor proxy, and neither can reach it. `/mcp` on the
 * onion copy says that this address is outside Tor. Nor a testnet one: that server reads mainnet.
 */
export const MCP_URL = `${isOnion || isTestnet ? PUBLIC_API_URL : API_BASE_URL}/mcp`;

/** The same server inside Tor, for a client that can use a Tor proxy. */
export const ONION_MCP_URL = `${ONION_API_URL}/mcp`;
