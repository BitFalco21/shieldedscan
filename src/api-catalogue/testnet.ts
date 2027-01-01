import { API_URL } from "@/lib/network";
import { API_BASE_URL, CURL } from "./base-url";
import { FORMAT_PARAM } from "./exports";
import type {
  ApiCodeExample,
  ApiEndpoint,
  ApiErrorRow,
  ApiGroup,
  ApiParam,
  ApiRateLimitRow,
} from "./types";

/**
 * What `/v1` serves on testnet, and how `/api-docs` describes it there.
 *
 * A list of what is served, not of what is left out: an endpoint added later stays absent there until
 * somebody has checked it on that chain. Absent, for example, are the prices, swaps and labels, which
 * exist on mainnet only, and every read of a table that no job fills on testnet, where an empty answer
 * would read as a fact about the chain. The reorg log is absent too: it records what our node saw,
 * which has not been checked on that chain.
 */
export const TESTNET_ENDPOINTS: readonly string[] = [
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

/** Served beside the API by a process of its own, so it is in no list of the API's endpoints. */
const STREAM_PATH = "/v1/stream";

/** An Orchard to Ironwood migration, in block 4,753,705. */
const TXID = "120e4f2ab33e8071c85f655b1e27a25c16bc5005e9f1c3ef29acb0ff40c728a9";

/** Real values on that chain, so that the first click there returns a real answer too. */
const EXAMPLES: Record<string, string> = {
  heightOrHash: "4753705",
  q: "4753705",
  txid: TXID,
  // The address NU6.1 paid testnet's lockbox to (`domain/lockbox-disbursement.ts`).
  address: "t2RnBRiqrN1nW4ecZs1Fj3WWjNdnSs4kiX8",
};

/** The prefixes `type` names, as testnet writes them. */
const PREFIXES: readonly [RegExp, string][] = [
  [/\btu1…/g, "tutest1…"],
  [/\bt1…/g, "tm…"],
  [/\bt3…/g, "t2…"],
  [/\bzs…/g, "ztestsapling1…"],
  [/\bu1…/g, "utest1…"],
];

/**
 * What the mainnet texts say of prices, swaps, ranks and the onion address, none of which testnet has.
 * A test holds each pair to a text that exists, so a reworded original cannot slip through.
 */
export const REWORDED: readonly (readonly [string, string])[] = [
  ["Blocks, transactions and swaps", "Blocks and transactions"],
  [", and of swaps in and out of Zcash", ""],
  ["`mempool`, `mined` and `swaps`", "`mempool` and `mined`"],
  ["With the other channels, read `/v1/crosschain/transfers`, and the", "With `mined`, read the"],
  ["; only after `venue-silent` may swaps be missing for good", ""],
  [
    "blocks that do not link), `index-behind` (our node has blocks our index lacks), `venue-silent` (the swap protocol named in `venue` has not answered us for ten minutes).",
    "blocks that do not link) and `index-behind` (our node has blocks our index lacks).",
  ],
  [" Use our onion address if we should not learn who watches.", ""],
  ["The price and 24h figures can be null", "The 24h figures can be null"],
  [
    "Tip height, supply, price and 24h activity. The price and 24h",
    "Tip height, supply and 24h activity. The 24h",
  ],
  ["; `crosschain` lists the public swaps it is the Zcash leg of", ""],
  [
    "exact balances, its `rank` on the transparent rich list, its transaction count, and the first and last block it appears in. `balanceZat` and `txCount` (every address, emptied ones too) are current; `rank` is as of `rankAsOfHeight`, the height the rich list's balances cover.",
    "exact balances and the first and last block it appears in. Its `rank` and `txCount` are not computed on testnet: both are null, with the reason `unmeasured`.",
  ],
  ["balances, `txCount`, `spendCount`", "balances, `spendCount`"],
  [
    "a floor on its key's signatures), `rank` and its `pqLock`",
    "a floor on its key's signatures) and its `pqLock`",
  ],
  ["1 ZEC = ", "1 TAZ = "],
  [" (or of cross-chain groups)", ""],
  ["; on cross-chain data its code is `not_exportable`", ""],
  ["The block, transaction or transfer does not exist", "The block or transaction does not exist"],
];

const onTestnet = (text: string): string =>
  REWORDED.reduce((t, [from, to]) => t.replace(from, to), text);

const param = (p: ApiParam): ApiParam => ({
  ...p,
  description: onTestnet(p.description),
  type: PREFIXES.reduce((type, [from, to]) => type.replace(from, to), p.type),
  ...(EXAMPLES[p.name] === undefined ? {} : { example: EXAMPLES[p.name] }),
});

const endpoint = (e: ApiEndpoint): ApiEndpoint => ({
  ...e,
  title: onTestnet(e.title),
  description: onTestnet(e.description),
  // A file would not say which chain's coins it lists, so that API refuses every one.
  params: e.params.filter((p) => p !== FORMAT_PARAM).map(param),
  // One note is about the transaction that the mainnet page prefills, the other about a swap.
  ...(e.notes === undefined
    ? {}
    : { notes: e.notes.filter((n) => !/prefilled txid|^\*\*`swap`/.test(n)).map(onTestnet) }),
});

export const testnetGroups = (groups: readonly ApiGroup[]): ApiGroup[] =>
  groups
    .map((g) => ({
      ...g,
      endpoints: g.endpoints
        .filter((e) => e.path === STREAM_PATH || TESTNET_ENDPOINTS.includes(e.path))
        .map(endpoint),
    }))
    .filter((g) => g.endpoints.length > 0);

/** The ceilings over all callers, which are lower there, by the scope the mainnet table gives them. */
const CEILINGS: Record<string, string> = {
  "Global, all callers": "1,200 requests",
  "Block list, all callers": "200 requests",
  "Unspent outputs, all callers": "100 requests",
};

const SCOPES = /^(Per IP|Global|Block list|Unspent outputs|Stream|Per day)\b/;

export const testnetRateLimits = (rows: readonly ApiRateLimitRow[]): ApiRateLimitRow[] =>
  rows
    .filter((r) => SCOPES.test(r.scope))
    .map((r) => ({
      ...r,
      limit: CEILINGS[r.scope] ?? r.limit,
      note: r.note
        .replace("Of these, at most 100 over Tor. ", "")
        .replace(" If you need the whole dataset, use the open dataset instead of polling.", "")
        .replace("(tu1)", "(tutest1)"),
    }));

/** The conventions that speak of what only mainnet has. */
const MAINNET_CONVENTIONS = ["coverage", "exports", "tor", "testnet"];

export const testnetConventions = <T extends { id: string; title: string; body: string }>(
  rows: readonly T[],
): { id: string; title: string; body: string }[] => [
  {
    id: "testnet",
    title: "This is the testnet API",
    body: `Testnet coins are worth nothing, and the chain can be reset. Prices, swaps, labels, files and the endpoints missing here are on mainnet's API, \`${API_URL.mainnet}\`. Every answer the API itself gives names its chain in \`X-Zcash-Network\` (a 429 comes from the proxy in front and does not), and an address of the other network is a 400 that says which host to ask.`,
  },
  ...rows
    .filter((r) => !MAINNET_CONVENTIONS.includes(r.id))
    .map((r) => ({ ...r, body: onTestnet(r.body) })),
];

export const testnetErrors = (rows: readonly ApiErrorRow[]): ApiErrorRow[] =>
  rows.map((r) =>
    r.status === "422"
      ? {
          ...r,
          meaning:
            "An address with more entries than one read covers (`too_large`): a busy one for its unspent outputs, a post-quantum one for its totals. Its transactions still page.",
        }
      : { ...r, meaning: onTestnet(r.meaning) },
  );

export const TESTNET_CODE_EXAMPLES: ApiCodeExample[] = [
  {
    language: "JavaScript",
    code: `const BASE = "${API_BASE_URL}";

// What an address can spend, as of one block
const address = "${EXAMPLES.address}";
const coins = await (await fetch(BASE + "/v1/addresses/" + address + "/unspent")).json();
console.log(coins.count, "coins,", coins.totalZat, "zat at block", coins.block.height);

// The privacy reading of one transaction
const privacy = await (await fetch(BASE + "/v1/transactions/${TXID}/privacy")).json();
console.log(privacy.kind, privacy.migration); // "shielded", { fromPools: ["orchard"], ... }

// Nulls always come with reasons — never coerce them
if (privacy.publicValueZat === null) {
  console.log("no public value:", privacy.unknowns.publicValueZat); // "shielded"
}`,
  },
  {
    language: "Python",
    code: `import requests

BASE = "${API_BASE_URL}"

# The newest blocks
for block in requests.get(f"{BASE}/v1/blocks", params={"limit": 5}).json()["items"]:
    print(block["height"], block["hash"], block["txCount"])`,
  },
  {
    language: "cURL",
    code: `# The tip
${CURL} ${API_BASE_URL}/v1/chain

# A transaction with its raw bytes
${CURL} "${API_BASE_URL}/v1/transactions/${TXID}?include=raw"

# New blocks and pending transactions as they happen
${CURL} -N ${API_BASE_URL}/v1/stream`,
  },
];
