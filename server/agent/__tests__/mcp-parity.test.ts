import { beforeAll, describe, expect, it } from "vitest";
import { API_GROUPS } from "@/api-catalogue";
import { allSeriesSpecs } from "@/domain";
import { AgentTools, TOOL_NAMES, type ChainRequester, type ToolName } from "../tools";
import { makeChain, makeV1, FIXTURE_NOW_MS } from "../testing/fixture-world";

/**
 * Every endpoint an MCP client can call, Zeno can reach — or the table says why not.
 *
 * MCP tools are generated from the `/api-docs` catalogue, so a published endpoint becomes an MCP
 * tool automatically, while Zeno's tools are hand-built. This table makes a new endpoint fail the
 * build until someone names the Zeno tool that reaches it.
 *
 * A row names a tool and, where it has one, the facet, mode, topic or series value that dispatches
 * it; that value is checked against the tool's own schema, so a renamed facet fails here too. Some
 * endpoints are reached through a private twin, because aggregates route through `/chain/*`; the
 * row still names the tool that answers the same question. An endpoint deliberately left out says
 * why in `unreached`.
 */
type Reach = { tool: ToolName; via?: string } | { unreached: string };

const REACHED_BY: Readonly<Record<string, Reach>> = {
  "chain-info": { tool: "chain_status", via: "chain" },
  blocks: { tool: "chain_activity", via: "recent-blocks" },
  "block-detail": { tool: "lookup_block" },
  "block-transactions": { tool: "lookup_block" },
  // It announces what this facet lists; an answer that never ends cannot be read by a tool call.
  stream: { tool: "chain_activity", via: "recent-blocks" },
  "stream-websocket": { tool: "lookup_address" },
  transactions: { tool: "chain_activity", via: "recent-transactions" },
  "transaction-detail": { tool: "lookup_transaction" },
  address: { tool: "lookup_address" },
  "address-transactions": { tool: "lookup_address" },
  // The same history as a file, offered for a transparent address the reader typed.
  "address-export": { tool: "export_data", via: "address-history" },
  // What a question about its coins needs is their total, which is the balance.
  "address-unspent": { tool: "lookup_address" },
  "address-activity": { tool: "lookup_address" },
  "address-extremes": { tool: "lookup_address" },
  "address-balance": { tool: "lookup_address" },
  // The search classifier routes an identifier to its lookup; there is nothing else to search.
  search: { tool: "lookup_transaction" },
  "rich-list": { tool: "explorer_insights", via: "holder-distribution" },
  "rich-list-distribution": { tool: "explorer_insights", via: "holder-distribution" },
  // The same names, sources, balances and ranks, read from the private route beside the label table.
  labels: { tool: "site_guide", via: "labels" },
  "exchange-reserves": { tool: "chain_activity", via: "exchange-reserves" },
  "exchange-flows": { tool: "chain_activity", via: "exchange-flows" },
  "exchange-movements": { tool: "chain_activity", via: "exchange-flows" },
  descriptor: { tool: "site_guide", via: "api" },
  status: { tool: "chain_status", via: "status" },
  // The same committed corpus, served from the same module.
  reference: { tool: "zcash_reference" },
  supply: { tool: "chain_status", via: "supply" },
  circulating: { tool: "chain_status", via: "supply" },
  "post-quantum": { tool: "chain_status", via: "post-quantum" },
  "analytics-quantum": { tool: "chain_status", via: "post-quantum" },
  fees: { tool: "chain_status", via: "fees" },
  prices: { tool: "zec_price_history" },
  halving: { tool: "chain_status", via: "halving" },
  mining: { tool: "chain_status", via: "mining" },
  "nodes-summary": { tool: "chain_status", via: "nodes" },
  "nodes-list": {
    unreached:
      "per-node rows are for browsing /network/nodes; every question about the network is a count the 'nodes' facet carries",
  },
  "nodes-geography": { tool: "chain_status", via: "nodes" },
  "nodes-concentration": { tool: "chain_status", via: "nodes" },
  "nodes-history": { tool: "chain_status", via: "node-history" },
  attestations: { tool: "chain_status", via: "attestations" },
  "wallet-servers": { tool: "chain_status", via: "wallet-servers" },
  // The facet carries the document's address and every verdict the file proves.
  "attestation-document": { tool: "chain_status", via: "attestations" },
  "tx-privacy": { tool: "lookup_transaction" },
  transfers: { tool: "crosschain", via: "transfers" },
  "transfers-top": { tool: "crosschain", via: "transfers" },
  transfer: {
    unreached:
      "a transfer id is the venue's own key, which no reader asks by; lookup_transaction covers its Zcash leg",
  },
  "zcash-name": {
    unreached:
      "a name is a payment instruction from a third-party registry, not a chain figure; an answer that garbled the address would send money astray",
  },
  "crosschain-aggregate": { tool: "crosschain", via: "aggregate" },
  flows: { tool: "explorer_analytics", via: "crosschain-flows" },
  destinations: { tool: "crosschain", via: "destinations" },
  "reorgs-list": { tool: "chain_status", via: "reorgs" },
  "reorgs-summary": { tool: "chain_status", via: "reorgs" },
  "mempool-summary": { tool: "explorer_analytics", via: "mempool" },
  "mempool-transactions": { tool: "explorer_analytics", via: "mempool" },
  monthly: { tool: "explorer_analytics", via: "monthly" },
  activity: { tool: "chain_activity", via: "window" },
  "shielding-flow": { tool: "explorer_insights", via: "shielding-flow" },
  migrations: { tool: "chain_activity", via: "window" },
  "analytics-pools": { tool: "chain_activity", via: "pool-balances" },
  "analytics-pool-usage": { tool: "chain_activity", via: "pools" },
  "analytics-transparent": { tool: "chain_activity", via: "transparent" },
  "analytics-coin-age": { tool: "chain_activity", via: "coin-age" },
  "analytics-coin-age-spent": { tool: "chain_activity", via: "old-coins-spent" },
  // Block-weighted difficulty and block size per period are 'window' measures.
  "analytics-network": { tool: "chain_activity", via: "window" },
  "analytics-miners": { tool: "chain_activity", via: "miners" },
  "analytics-fees": { tool: "chain_activity", via: "fees" },
  "analytics-fee-convention": { tool: "chain_activity", via: "fee-convention" },
  "analytics-blocks": { tool: "chain_history", via: "blocks" },
  "analytics-largest": { tool: "chain_history", via: "largest" },
  "rich-list-months": { tool: "chain_history", via: "holders" },
  "rich-list-month": { tool: "chain_history", via: "top-holders" },
  "analytics-tx-versions": { tool: "chain_history", via: "versions" },
  "analytics-output-types": { tool: "chain_history", via: "output-types" },
  "mempool-waits": { tool: "chain_activity", via: "mempool-waits" },
  "analytics-ironwood": { tool: "explorer_insights", via: "ironwood-inflow" },
  "analytics-records": { tool: "chain_status", via: "records" },
  "mining-pools": { tool: "chain_activity", via: "mining-pools" },
  "mining-pool": { tool: "chain_activity", via: "mining-pools" },
  "mining-pools-series": { tool: "chain_activity", via: "mining-pools" },
  nsm: { tool: "chain_activity", via: "nsm" },
  "mining-pools-arrival": { tool: "chain_activity", via: "block-arrival" },
};

/** Every string `enum` anywhere in a JSON schema. */
function enumValues(schema: unknown): string[] {
  if (Array.isArray(schema)) return schema.flatMap(enumValues);
  if (typeof schema !== "object" || schema === null) return [];
  return Object.entries(schema as Record<string, unknown>).flatMap(([key, value]) =>
    key === "enum" && Array.isArray(value)
      ? value.filter((v): v is string => typeof v === "string")
      : enumValues(value),
  );
}

describe("every published endpoint is reachable by Zeno, or says why not", () => {
  const endpoints = API_GROUPS.flatMap((g) => g.endpoints);
  const defs = new Map(
    new AgentTools(makeV1(), makeChain(), () => FIXTURE_NOW_MS)
      .defs()
      .map((d) => [d.function.name, d.function.parameters]),
  );

  it("maps every endpoint in the /api-docs catalogue, and nothing that is not in it", () => {
    const ids = endpoints.map((e) => e.id);
    expect(ids.filter((id) => !(id in REACHED_BY))).toEqual([]);
    expect(Object.keys(REACHED_BY).filter((id) => !ids.includes(id))).toEqual([]);
  });

  it("names tools and dispatch values that exist", () => {
    const broken: string[] = [];
    for (const [id, reach] of Object.entries(REACHED_BY)) {
      if ("unreached" in reach) continue;
      if (!(TOOL_NAMES as readonly string[]).includes(reach.tool)) {
        broken.push(`${id}: no tool ${reach.tool}`);
      } else if (reach.via !== undefined && !enumValues(defs.get(reach.tool)).includes(reach.via)) {
        broken.push(`${id}: ${reach.tool} has no '${reach.via}'`);
      }
    }
    expect(broken).toEqual([]);
  });

  it("keeps deliberate exclusions rare and explained", () => {
    const unreached = Object.values(REACHED_BY).filter((r) => "unreached" in r);
    expect(unreached.length).toBeLessThanOrEqual(3);
    for (const r of unreached)
      expect(("unreached" in r ? r.unreached : "").length).toBeGreaterThan(40);
  });
});

/**
 * The other direction: every route Zeno reads off the private surface, which an MCP client cannot
 * call. Each is found by dispatching every tool with every value its schema offers and recording
 * what reaches the chain requester, so a new private read fails the build until this table says
 * whether MCP users get the same answer, and if not, why.
 *
 * `twin` names the /api-docs endpoint that serves the same figures; `lacks` says what that twin
 * does not serve yet. `unpublished` is a read with no public twin, and why it has none. Paths are
 * the route patterns, with the sampled address shown as `:address` and the query dropped.
 */
type PrivateRead = { twin: string; lacks?: string } | { unpublished: string };

const PRIVATE_READS: Readonly<Record<string, PrivateRead>> = {
  "/chain/addresses/:address/activity": {
    twin: "address-activity",
    lacks:
      "the `applied` echo verifyWindowEcho checks, and `complete` as a field rather than a note",
  },
  "/chain/addresses/:address/value-extremes": {
    twin: "address-extremes",
    lacks:
      "`complete` and `fromHeight` as fields; the public payload states them in a coverage note",
  },
  "/chain/rich-list/summary": {
    twin: "rich-list-distribution",
    lacks:
      "the top addresses with the names this site prints beside them; /v1 gives names only through /v1/labels",
  },
  "/chain/rich-list": {
    twin: "rich-list",
    lacks: "`fromRank`: the public list pages by cursor only, so rank 500 is many reads away",
  },
  "/crosschain/volume-series": {
    twin: "crosschain-aggregate",
    lacks:
      "both grains in one read, with no window, and the trailing 7- and 30-day totals Zeno derives from it",
  },
  "/chain/analytics/window": {
    twin: "activity",
    lacks:
      "open-ended windows, ranking by ZEC shielded or unshielded, block size or difficulty, `daysCovered`, and the migration matrix in the same read",
  },
  "/chain/analytics/ironwood": {
    twin: "analytics-ironwood",
    lacks: "the hourly balance series and the rolling 24h, 7d and 30d migration totals",
  },
  "/chain/analytics/fee-kinds": {
    twin: "analytics-fees",
    lacks: "fees by transaction kind in one read, and the record fees valued at that day's close",
  },
  // With `basis=transaction`; the per-pool default is a different quantity.
  "/chain/analytics/shielding-flow-days": { twin: "shielding-flow" },
  // The series `make_chart` plots: the private routes `/charts` reads, so the console draws what
  // the page draws. Each has a public twin over any window; what the twin lacks is the one-read form.
  "/chain/analytics/supply-days": {
    twin: "analytics-pools",
    lacks: "every complete day's close for all of history in one unpaged read, as /charts reads it",
  },
  "/chain/analytics/months": {
    twin: "monthly",
    lacks: "nothing for the counts plotted; it is the exact series /charts draws, read in one call",
  },
  "/chain/analytics/days": {
    twin: "activity",
    lacks:
      "the trailing year per day in one unparameterised read, as the /charts range toggle uses",
  },
  "/chain/analytics/shielding-flow": { twin: "shielding-flow" },
  "/chain/analytics/fee-totals": {
    twin: "activity",
    lacks:
      "both grains in one read with each period's block coverage, as the fee-totals chart draws",
  },
  "/chain/analytics/pool-usage": {
    twin: "analytics-pool-usage",
    lacks: "every day since launch for all four pools in one unpaged read, as /charts reads it",
  },
  "/chain/analytics/blocks-daily": {
    twin: "analytics-network",
    lacks: "the day's top height beside its block count, which the blocks-per-day target reads",
  },
  "/chain/analytics/transparent-days": {
    twin: "analytics-transparent",
    lacks: "every day's active-address count since launch in one unpaged read, as /charts reads it",
  },
  "/chain/analytics/network-daily": {
    twin: "analytics-network",
    lacks: "every day since launch in one unpaged read, without the block counts behind each",
  },
  "/chain/analytics/pool-migrations": {
    twin: "migrations",
    lacks: "the ZEC migrated into each pool every day since launch in one unpaged read",
  },
  "/chain/analytics/note-trees": {
    twin: "analytics-pool-usage",
    lacks: "each pool's note tree at every day's close since launch in one unpaged read",
  },
  "/chain/analytics/fee-kinds-days": {
    twin: "analytics-fees",
    lacks: "the trailing year's daily median per kind in one unparameterised read",
  },
  "/chain/analytics/miner-shares": {
    twin: "analytics-miners",
    lacks: "the largest miners' share of every month since launch in one read",
  },
  "/crosschain/inflow-by-chain": {
    twin: "crosschain-aggregate",
    lacks: "every month's ZEC from each source chain in one read, as /charts reads it",
  },
  "/crosschain/outflow-by-chain": {
    twin: "crosschain-aggregate",
    lacks: "every month's ZEC to each destination chain in one read, as /charts reads it",
  },
  "/crosschain/venue-months": {
    twin: "crosschain-aggregate",
    lacks: "every month's ZEC through each venue, both directions, in one read",
  },
  "/chain/analytics/tx-counts": { twin: "analytics-records" },
  "/chain/mining/terms": {
    unpublished:
      "the subsidy, solution rate and price behind /mining-cost in one read, each already published on its own",
  },
  "/chain/zips": {
    unpublished:
      "an index of ZIP headers whose canonical machine-readable source is github.com/zcash/zips itself",
  },
  "/chain/market/assets": {
    unpublished: "CoinGecko's market figures for other assets, which are not ours to republish",
  },
  "/chain/analytics/fees24h": { twin: "analytics-fees" },
  "/chain/reorgs/orphan-rate": { twin: "reorgs-summary" },
  "/chain/reorgs/weekly": { twin: "reorgs-summary" },
  "/chain/network/block-marks": {
    unpublished:
      "a reading of the coinbase marks by reviewed pool, which this site frames on the per-software pages rather than publishing as a census of node software",
  },
  "/chain/network/software": {
    twin: "nodes-summary",
    lacks:
      "one client's weekly release mix and its own hosting and countries; the summary has its releases now",
  },
  "/chain/network/releases": {
    twin: "nodes-summary",
    lacks:
      "the daily record of each release's protocol version and tip lag, and the lag of a release under three nodes",
  },
  "/chain/network/crawls": {
    twin: "nodes-summary",
    lacks:
      "the crawl record's span and count, which the index's maturity (days watched, share new per day) is judged from",
  },
  "/chain/network/peers": {
    unpublished:
      "our own node's peer table, one node's view rather than a figure about the network",
  },
  "/chain/network/peers/software": {
    unpublished:
      "the software our own node's peers reported to it, one node's view rather than a figure about the network",
  },
  "/chain/defillama/zec-pools": {
    unpublished:
      "DefiLlama's figures for wrapped-ZEC pools on other chains, read from someone else's free tier",
  },
};

/** A value for each required parameter that has no enum, by name. */
const SAMPLE_ARGS: Readonly<Record<string, unknown>> = {
  txid: "a".repeat(64),
  heightOrHash: "3000000",
  address: "t1RankFiveHundredFixtureAddress00001",
  expressions: ["1 + 1"],
};

/** Tools whose schema requires one of two parameters, which the schema cannot say. */
const BASE_ARGS: Partial<Record<ToolName, Record<string, unknown>>> = {
  zec_price_history: { days: 30 },
  // Named by either of two arguments, so neither is required by the schema.
  lookup_block: { heightOrHash: "3484794" },
  // Required by one mode and ignored by the others.
  chain_history: { month: "2026-01" },
};

interface ToolSchema {
  properties?: Record<string, { type?: string; enum?: string[]; items?: { enum?: string[] } }>;
  required?: string[];
}

/**
 * Every argument set worth dispatching for one tool: each value of each required enum, then each
 * optional enum value, each flag and a two-sided window on top of it. A combination the tool
 * refuses is skipped, and the coverage test below catches a required value that never dispatched.
 */
function argumentSets(tool: ToolName, schema: ToolSchema): Record<string, unknown>[] {
  // A chart's series are objects, not an enum: every series the families name, over a year and
  // over all of history, so every source a chart can read is read here.
  if (tool === "make_chart") {
    return allSeriesSpecs().flatMap((spec) => [
      { series: [spec], range: "1y" },
      { series: [spec], range: "all" },
    ]);
  }
  const props = Object.entries(schema.properties ?? {});
  const enumOf = (p: (typeof props)[number][1]) => p.enum ?? p.items?.enum;
  const as = (p: (typeof props)[number][1], v: string) => (p.type === "array" ? [v] : v);
  let bases: Record<string, unknown>[] = [{ ...BASE_ARGS[tool] }];
  for (const [name, p] of props) {
    if (!(schema.required ?? []).includes(name)) continue;
    const values = enumOf(p);
    bases = values
      ? bases.flatMap((b) => values.map((v) => ({ ...b, [name]: as(p, v) })))
      : bases.map((b) => ({ ...b, [name]: SAMPLE_ARGS[name] }));
  }
  const optional = props.filter(([name]) => !(schema.required ?? []).includes(name));
  return bases.flatMap((base) => {
    const sets = [base];
    for (const [name, p] of optional) {
      for (const v of enumOf(p) ?? []) sets.push({ ...base, [name]: as(p, v) });
      if (p.type === "boolean") sets.push({ ...base, [name]: true });
    }
    return sets.flatMap((s) => [s, { ...s, from: "2026-01-01", to: "2026-02-01" }]);
  });
}

describe("every private route Zeno reads is published, or says why not", () => {
  const reads = new Set<string>();
  const accepted: { tool: string; args: Record<string, unknown> }[] = [];

  function recordingChain(): ChainRequester {
    const chain = makeChain();
    return {
      request: (path) => {
        reads.add(path.replace(/\?.*$/, "").replace(String(SAMPLE_ARGS.address), ":address"));
        return chain.request(path);
      },
    };
  }
  const tools = new AgentTools(makeV1(), recordingChain(), () => FIXTURE_NOW_MS);

  beforeAll(async () => {
    for (const def of tools.defs()) {
      const tool = def.function.name as ToolName;
      for (const args of argumentSets(tool, def.function.parameters as ToolSchema)) {
        const result = await tools.dispatch(tool, JSON.stringify(args));
        if (!result.content.startsWith("invalid arguments")) accepted.push({ tool, args });
      }
    }
    // Every tool and every enum value, in process: ~5 s alone, well past 10 s under a full
    // parallel run, where the default bound failed it while every dispatch succeeded.
  }, 60_000);

  it("dispatches every tool, and every value of each required enum, at least once", () => {
    const missed: string[] = [];
    for (const def of tools.defs()) {
      const schema = def.function.parameters as ToolSchema;
      const runs = accepted.filter((a) => a.tool === def.function.name);
      if (runs.length === 0) missed.push(def.function.name);
      for (const name of schema.required ?? []) {
        const p = schema.properties?.[name];
        for (const v of p?.enum ?? p?.items?.enum ?? []) {
          if (!runs.some((r) => [r.args[name]].flat().includes(v)))
            missed.push(`${def.function.name} ${name}=${v}`);
        }
      }
    }
    expect(missed).toEqual([]);
  });

  it("lists every private route a tool reads, and nothing it no longer reads", () => {
    const routes = [...reads].sort();
    expect(routes.filter((r) => !(r in PRIVATE_READS))).toEqual([]);
    expect(Object.keys(PRIVATE_READS).filter((r) => !routes.includes(r))).toEqual([]);
  });

  it("names twins that are in the catalogue, and explains every gap", () => {
    const ids = API_GROUPS.flatMap((g) => g.endpoints).map((e) => e.id);
    const broken: string[] = [];
    for (const [route, read] of Object.entries(PRIVATE_READS)) {
      if ("twin" in read && !ids.includes(read.twin))
        broken.push(`${route}: no endpoint ${read.twin}`);
      const why = "unpublished" in read ? read.unpublished : read.lacks;
      if (why !== undefined && why.length < 40) broken.push(`${route}: explain why`);
    }
    expect(broken).toEqual([]);
  });
});
