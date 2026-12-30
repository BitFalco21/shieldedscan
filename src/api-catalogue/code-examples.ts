import { API_BASE_URL, CURL, MCP_URL, ONION_MCP_URL } from "./base-url";
import { isOnion } from "@/lib/site";
import type { ApiCodeExample } from "./types";

/** Only for the onion copy, whose addresses open nowhere but inside Tor. */
const onOnion = (lines: string) => (isOnion ? lines : "");

export const API_CODE_EXAMPLES: ApiCodeExample[] = [
  {
    language: "JavaScript",
    code: `${onOnion("// An onion address opens only inside Tor: run this in Tor Browser.\n")}const BASE = "${API_BASE_URL}";

// The value-pool supply accounting
const supply = await (await fetch(BASE + "/v1/supply")).json();
console.log(supply.pools.map((p) => p.pool + ": " + p.balanceZat));

// The privacy reading of one transaction
const txid = "25d87ba678308c4b88b5b3cfebf4eda388d2e3523f2cf93c03ea2894b0fe8a1e";
const privacy = await (await fetch(BASE + "/v1/transactions/" + txid + "/privacy")).json();
console.log(privacy.kind, privacy.migration); // "shielded", { fromPools: ["orchard"], ... }

// Nulls always come with reasons — never coerce them
if (privacy.publicValueZat === null) {
  console.log("no public value:", privacy.unknowns.publicValueZat); // "shielded"
}`,
  },
  {
    language: "Python",
    code: `${onOnion("# Needs Tor running, and: pip install requests[socks]\n")}import requests

BASE = "${API_BASE_URL}"${onOnion('\nrequests = requests.Session()\nrequests.proxies = {"http": "socks5h://127.0.0.1:9050"}')}

# Halving countdown
halving = requests.get(f"{BASE}/v1/network/halving").json()
print(f"{halving['blocksRemaining']} blocks to halving ~ {halving['estimatedAt']}")

# Where inbound cross-chain ZEC lands — with the denominator, always
dest = requests.get(f"{BASE}/v1/crosschain/destinations", params={"direction": "in"}).json()
share = dest["shieldedCapableShare"]
print(f"shielded-capable: {share['pct']}% ({share['numerator']}/{share['denominator']})")`,
  },
  {
    language: "cURL",
    code: `# Circulating supply as a bare number (aggregator-ready)
${CURL} ${API_BASE_URL}/v1/supply/circulating

# ZIP-317 conventional fees
${CURL} ${API_BASE_URL}/v1/network/fees

# Recent cross-chain transfers, keyset-paginated
${CURL} "${API_BASE_URL}/v1/crosschain/transfers?limit=5"

# Monthly shielded pool balances as a CSV file
${CURL} -fo pools.csv "${API_BASE_URL}/v1/analytics/pools?format=csv"

# One address's whole history as a CSV file
${CURL} -fo history.csv "${API_BASE_URL}/v1/addresses/t1a7HnBdsBSvkGZQXD5vPYqoWRvnpG555Jy/export"`,
  },
  {
    language: "MCP",
    code: `# Every endpoint on this page as a tool for an AI assistant. Keyless, read-only,
# stateless Streamable HTTP; tool names and descriptions come from this page.
# Server URL: ${MCP_URL}${onOnion(`\n# That address is outside Tor. For a client that can use a Tor proxy: ${ONION_MCP_URL}`)}

# Claude Code
claude mcp add --transport http shieldedscan ${MCP_URL}

# Clients configured with JSON
{ "mcpServers": { "shieldedscan": { "url": "${MCP_URL}" } } }`,
  },
];
