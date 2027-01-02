import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { AgentTools, TOOL_NAMES, type ToolName, type ToolResult } from "../tools";
import { CHART_SOURCES, seriesSource } from "../tools/chart-sources";
import type { PlotSeriesSpec } from "@/domain";
import { ADDRESS_INFO, FIXTURE_NOW_MS, makeChain, makeV1, TXID } from "../testing/fixture-world";

/**
 * Every route a page reads, Zeno can reach — or the table says why not.
 *
 * `mcp-parity.test.ts` holds Zeno to the published `/v1` surface; this holds it to the pages. The
 * site's adapters (`src/data/*.ts`) request ~90 private and public routes, and a figure a page
 * prints but no tool reads is a figure Zeno can describe (`site-guide.ts`) and not state. The
 * per-software pages were exactly that until 'node-software' was wired.
 *
 * Paths are read from the adapters' own source, not restated, so a new adapter request fails the
 * build until this table names the tool and arguments that reach the same data, or an exclusion
 * with its reason. The arguments are checked against the tool's own schema and dispatched in the
 * fixture world, so a renamed facet or mode fails here too.
 *
 * Reaching the same DATA is the claim, not reading the same route: a private series the page draws
 * whole is often answered from its windowed `/v1` twin or a private aggregate over the same index.
 */
type PageRead =
  { tool: ToolName; args: Record<string, unknown>; same?: true } | { excluded: string };

/** An address the fixture world holds, so the lookup answers rather than 404s. */
const ADDRESS = ADDRESS_INFO.address;
const status = (...include: string[]): PageRead => ({ tool: "chain_status", args: { include } });
/** A facet that reads the page's own route, which the gate then checks it did. */
const statusSame = (include: string): PageRead => ({
  tool: "chain_status",
  args: { include: [include] },
  same: true,
});
const activity = (mode: string, more: Record<string, unknown> = {}): PageRead => ({
  tool: "chain_activity",
  args: { mode, lastDays: 30, ...more },
});
const insight = (topic: string): PageRead => ({ tool: "explorer_insights", args: { topic } });
const series = (name: string): PageRead => ({ tool: "explorer_analytics", args: { series: name } });
const crosschain = (mode: string, more: Record<string, unknown> = {}): PageRead => ({
  tool: "crosschain",
  args: { mode, ...more },
});

/** /pulse draws figures Zeno reads directly; its routes are the stage's own shapes of them. */
const PULSE =
  "/pulse's stage internals; its figures are read directly — block movements by lookup_block, balances by chain_status 'supply', flows by chain_activity 'window', pending by explorer_analytics 'mempool'";

const PAGE_READS: Readonly<Record<string, PageRead>> = {
  "/chain/addresses/:param": { tool: "lookup_address", args: { address: ADDRESS } },
  "/chain/addresses/:param/transactions": {
    tool: "lookup_address",
    args: { address: ADDRESS, withTransactions: true },
  },
  "/chain/analytics/activity": activity("window", { groupBy: "day" }),
  "/chain/analytics/blocks-daily": activity("window", { groupBy: "day" }),
  "/chain/analytics/coin-age": activity("coin-age"),
  "/chain/analytics/fee-convention": activity("fee-convention"),
  "/chain/mempool/waits": activity("mempool-waits"),
  "/chain/analytics/days": activity("window", { groupBy: "day" }),
  "/chain/analytics/exchange-reserves": activity("exchange-reserves"),
  "/chain/analytics/fee-kinds": insight("transaction-costs"),
  // The trailing year of daily medians per kind, as a chart; the insight topic carries the months.
  "/chain/analytics/fee-kinds-days": {
    tool: "make_chart",
    args: { series: [{ family: "fees", stat: "median", kind: "transparent" }], range: "1y" },
    same: true,
  },
  "/chain/analytics/fee-totals": activity("window", { groupBy: "month" }),
  "/chain/analytics/fees24h": statusSame("fees-24h"),
  "/chain/analytics/ironwood": insight("ironwood-inflow"),
  "/chain/analytics/miner-shares": activity("miners"),
  // Every month since launch, one read: the window over all of history, by month.
  "/chain/analytics/months": { tool: "chain_activity", args: { mode: "window", groupBy: "month" } },
  "/chain/analytics/network-daily": activity("window", { groupBy: "day" }),
  "/chain/analytics/note-trees": activity("pools"),
  "/chain/analytics/pool-migrations": activity("window", { groupBy: "day" }),
  "/chain/analytics/pool-usage": activity("pools"),
  // The monthly gross flow; the daily trailing year is the insight topic below.
  "/chain/analytics/shielding-flow": activity("window", { groupBy: "month" }),
  "/chain/analytics/shielding-flow-days": insight("shielding-flow"),
  "/chain/analytics/supply": activity("pool-balances", { groupBy: "month" }),
  "/chain/analytics/supply-days": activity("pool-balances", { groupBy: "day" }),
  "/chain/analytics/transparent-days": activity("transparent", { groupBy: "day" }),
  "/chain/analytics/tx-counts": status("tx-counts"),
  "/chain/blocks": activity("recent-blocks"),
  "/chain/blocks/:param": { tool: "lookup_block", args: { heightOrHash: "3428150" } },
  "/chain/blocks/:param/transactions": {
    tool: "lookup_block",
    args: { heightOrHash: "3428150", withTransactions: true },
  },
  "/chain/blocks/latest": activity("recent-blocks"),
  // A transaction lookup that finds nothing carries the zero-indexer hub's answer (`hubQueue`).
  "/chain/hub-queue/:param": { tool: "lookup_transaction", args: { txid: TXID } },
  "/chain/info": status("chain"),
  "/chain/market/assets": statusSame("market"),
  "/chain/mempool": {
    excluded:
      "every pending transaction, for browsing /mempool; explorer_analytics 'mempool' carries their count, size and fees and the ten newest, and lookup_transaction reads any one",
  },
  "/chain/mempool/stats": series("mempool"),
  "/chain/miners": activity("mining-pools"),
  "/chain/miners/arrival": activity("block-arrival"),
  "/chain/miners/nsm": activity("nsm"),
  "/chain/miners/pools/:param/blocks": activity("mining-pools", { miningPool: "viabtc" }),
  // Every month since 2016 is one read, so it takes no trailing window.
  "/chain/miners/series": {
    tool: "chain_activity",
    args: { mode: "mining-pools", groupBy: "month" },
  },
  "/chain/mining/terms": status("mining"),
  "/chain/network/block-marks": statusSame("node-software"),
  // Every tab prints the index's maturity (days watched, share new per day) from this record.
  "/chain/network/crawls": statusSame("nodes"),
  "/chain/network/halving": status("halving"),
  // The counts and the hosting concentration; the latency and uptime histograms are withheld from
  // every public surface on purpose, since they mostly measure our own crawler.
  "/chain/network/health": status("nodes"),
  "/chain/network/attestations": status("attestations"),
  "/chain/wallet-servers": status("wallet-servers"),
  "/chain/network/countries": status("node-history"),
  "/chain/network/hosting": status("node-history"),
  "/chain/network/map": status("nodes"),
  "/chain/network/nodes": {
    excluded:
      "per-node rows for browsing /network/nodes; every question about the network is a count chain_status 'nodes' carries",
  },
  "/chain/network/peers": statusSame("node-software"),
  "/chain/network/peers/software": statusSame("node-software"),
  "/chain/network/releases": statusSame("node-software"),
  "/chain/network/software": statusSame("node-software"),
  "/chain/network/summary": status("nodes"),
  "/chain/network/topology": {
    excluded:
      "the gossip graph's drawing (hubs and who advertised whom); it holds no figure beyond the counts chain_status 'nodes' carries",
  },
  "/chain/pools": status("supply"),
  "/chain/post-quantum": status("post-quantum"),
  "/chain/analytics/quantum": status("post-quantum"),
  "/chain/pulse/frame": { excluded: PULSE },
  "/chain/pulse/pending": { excluded: PULSE },
  "/chain/pulse/ribbons": { excluded: PULSE },
  "/chain/pulse/window": { excluded: PULSE },
  "/chain/reorgs": status("reorgs"),
  "/chain/reorgs/orphan-rate": statusSame("reorgs"),
  "/chain/reorgs/summary": status("reorgs"),
  "/chain/reorgs/weekly": statusSame("reorgs"),
  "/chain/rich-list": insight("holder-distribution"),
  "/chain/rich-list/summary": insight("holder-distribution"),
  "/chain/social/post/:param/:param": {
    excluded:
      "a stored X post rendered as a share card; its figures are a snapshot of chain_status 'chain' and 'supply' taken when it was posted",
  },
  "/chain/stats": {
    excluded:
      "one venue's last trade and its change since the UTC open, for /stats; Zeno quotes the site's tracked price (chain_status 'chain') instead, a different quantity from one source, and the shielded share /stats prints is chain_status 'supply'",
  },
  "/chain/stats/series": {
    excluded:
      "that venue's intraday candles behind /stats's 24h and 7d charts; Zeno reads the stored daily closes (zec_price_history), so a price within the day is the one figure it cannot state",
  },
  "/chain/supply": status("supply"),
  "/chain/transactions": activity("recent-transactions"),
  "/chain/transactions/:param": { tool: "lookup_transaction", args: { txid: TXID } },
  "/chain/transactions/latest": activity("recent-transactions"),
  "/chain/zips": { tool: "zip_index", args: {} },
  "/chain/zns/name/:param": {
    excluded:
      "Zcash Name System lookups, out of Zeno's scope on purpose: a name is a payment instruction from a third-party registry, not a chain figure",
  },
  "/crosschain/aggregate": crosschain("aggregate"),
  "/crosschain/chains": crosschain("aggregate", { groupBy: "chain" }),
  "/crosschain/destination-windows": crosschain("destinations", { groupBy: "chain" }),
  "/crosschain/flows": series("crosschain-flows"),
  "/crosschain/inflow-by-chain": crosschain("aggregate", { groupBy: "chain", direction: "in" }),
  "/crosschain/inflow-kinds": crosschain("destinations"),
  "/crosschain/outflow-by-chain": crosschain("aggregate", { groupBy: "chain", direction: "out" }),
  "/crosschain/transfers": crosschain("transfers"),
  "/crosschain/transfers-count": crosschain("aggregate"),
  "/crosschain/transfers/:param": {
    excluded:
      "a transfer by the venue's own id, which no reader asks by; lookup_transaction covers its Zcash leg",
  },
  // A transaction's detail carries the swaps it is the Zcash leg of.
  "/crosschain/transfers/by-zcash-tx/:param": { tool: "lookup_transaction", args: { txid: TXID } },
  "/crosschain/venue-months": crosschain("aggregate", { groupBy: "venue" }),
  "/crosschain/volume": crosschain("aggregate"),
  "/crosschain/volume-series": insight("crosschain-volume"),
  "/v1/analytics/coin-age/spent": activity("old-coins-spent"),
  "/v1/analytics/largest": {
    tool: "chain_history",
    args: { mode: "largest", by: "transparent", lastDays: 30 },
    same: true,
  },
  "/v1/crosschain/transfers/top": crosschain("transfers", { sort: "largest" }),
  // Each exchange's labelled addresses and what they hold, as /exchanges lists them.
  "/v1/labels/exchanges": { ...activity("exchange-reserves", { withAddresses: true }), same: true },
  "/v1/labels/exchanges/flows": activity("exchange-flows"),
  "/v1/labels/exchanges/movements": activity("exchange-flows"),
  "/v1/prices/daily": { tool: "zec_price_history", args: { days: 30 } },
};

/** The site's data adapters: every `.ts` file directly under `src/data`, the port's adapters. */
const DATA_DIR = path.resolve(__dirname, "../../../src/data");

/**
 * Every API route a file requests, as a pattern: a `${…}` segment becomes `:param` and the query is
 * dropped. Comments are stripped first, so a path named in prose is not a request.
 */
export function requestedRoutes(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
  const found = new Set<string>();
  const literal =
    /["'`](?:\$\{[^}]*\})?(\/(?:chain|crosschain|v1)(?:\/[^"'`?\s]*)?)(?:\?[^"'`]*)?["'`]/g;
  for (const m of code.matchAll(literal)) {
    found.add(m[1]!.replace(/\$\{[^}]*\}/g, ":param"));
  }
  return [...found];
}

function adapterRoutes(): string[] {
  const routes = new Set<string>();
  for (const file of readdirSync(DATA_DIR)) {
    if (!file.endsWith(".ts")) continue;
    for (const r of requestedRoutes(readFileSync(path.join(DATA_DIR, file), "utf8"))) {
      routes.add(r);
    }
  }
  return [...routes].sort();
}

interface ToolSchema {
  properties?: Record<string, { enum?: string[]; items?: { enum?: string[] } }>;
}

describe("every route a page reads is reachable by Zeno, or says why not", () => {
  const tools = new AgentTools(makeV1(), makeChain(), () => FIXTURE_NOW_MS);
  const schemas = new Map(tools.defs().map((d) => [d.function.name, d.function.parameters]));
  const routes = adapterRoutes();
  const results = new Map<string, ToolResult>();

  beforeAll(async () => {
    for (const [route, read] of Object.entries(PAGE_READS)) {
      if ("excluded" in read) continue;
      const result = await tools.dispatch(read.tool, JSON.stringify(read.args));
      results.set(route, result);
    }
    // ~70 in-process dispatches: seconds alone, longer under a full parallel run.
  }, 60_000);

  it("reads the adapters' requests from their source", () => {
    // The extraction itself, held to routes known to be requested, so a regex that silently stops
    // matching cannot turn the table below into a check of nothing.
    expect(routes).toContain("/chain/network/block-marks");
    expect(routes).toContain("/chain/blocks/:param/transactions");
    expect(routes).toContain("/v1/prices/daily");
    expect(routes.length).toBeGreaterThan(80);
  });

  it("maps every requested route, and nothing no adapter requests", () => {
    expect(routes.filter((r) => !(r in PAGE_READS))).toEqual([]);
    expect(Object.keys(PAGE_READS).filter((r) => !routes.includes(r))).toEqual([]);
  });

  it("names tools and arguments the tool's own schema accepts", () => {
    const broken: string[] = [];
    for (const [route, read] of Object.entries(PAGE_READS)) {
      if ("excluded" in read) continue;
      if (!(TOOL_NAMES as readonly string[]).includes(read.tool)) {
        broken.push(`${route}: no tool ${read.tool}`);
        continue;
      }
      const props = (schemas.get(read.tool) as ToolSchema | undefined)?.properties ?? {};
      for (const [name, value] of Object.entries(read.args)) {
        const prop = props[name];
        if (prop === undefined) {
          broken.push(`${route}: ${read.tool} has no argument ${name}`);
          continue;
        }
        const allowed = prop.enum ?? prop.items?.enum;
        for (const v of [value].flat()) {
          if (allowed !== undefined && !allowed.includes(String(v))) {
            broken.push(`${route}: ${read.tool} ${name} has no '${String(v)}'`);
          }
        }
      }
    }
    expect(broken).toEqual([]);
  });

  it("dispatches every mapped call without an argument error", () => {
    const refused = [...results.entries()]
      .filter(([, r]) => /^(invalid arguments|unknown tool)/.test(r.content))
      .map(([route, r]) => `${route}: ${r.content.slice(0, 160)}`);
    expect(refused).toEqual([]);
  });

  it("answers every mapped call with data, never an outage or an error", () => {
    // A mapping that only dispatches would pass over a read that 404s or 500s in every world: the
    // claim is that Zeno can state the figure, so each call must answer, and answer whole.
    const failed: string[] = [];
    for (const [route, r] of results) {
      // A drawn chart cites its own page rather than a route, so the chart itself is the answer.
      if (r.endpoints.length === 0 && r.chart === undefined) {
        failed.push(`${route}: no read answered`);
      }
      if (r.content.includes("<unavailable source="))
        failed.push(`${route}: a read was unavailable`);
      if (/"error":\s*\{|not_found/.test(r.content)) failed.push(`${route}: an error envelope`);
    }
    expect(failed).toEqual([]);
  });

  it("reads the page's own route where the table says it does", () => {
    const pattern = (route: string) =>
      new RegExp(`^GET ${route.replace(/:param/g, "[^/?]+")}(\\?.*)?$`);
    // A chart reads its sources without listing them, so its route comes from the source table.
    const read = (route: string, call: PageRead): string[] => {
      if ("excluded" in call) return [];
      if (call.tool !== "make_chart") return results.get(route)?.endpoints ?? [];
      return (call.args.series as PlotSeriesSpec[]).flatMap((spec) => {
        const src = seriesSource(spec);
        return [src.daily?.source, src.monthly?.source]
          .filter((n): n is keyof typeof CHART_SOURCES => n !== undefined && n in CHART_SOURCES)
          .map((n) => `GET ${CHART_SOURCES[n].path}`);
      });
    };
    const missed = Object.entries(PAGE_READS)
      .filter(([, call]) => !("excluded" in call) && call.same === true)
      .filter(([route, call]) => !read(route, call).some((e) => pattern(route).test(e)))
      .map(([route, call]) => `${route}: ${read(route, call).join(", ")}`);
    expect(missed).toEqual([]);
  });

  it("keeps exclusions few and explained", () => {
    const excluded = Object.values(PAGE_READS).filter(
      (r): r is { excluded: string } => "excluded" in r,
    );
    // Raising this is a decision: a page figure Zeno cannot state.
    // Exactly today's count: adding one is a decision, and removing one lowers this with it.
    expect(excluded.length).toBe(12);
    for (const r of excluded) expect(r.excluded.length).toBeGreaterThan(40);
  });
});
