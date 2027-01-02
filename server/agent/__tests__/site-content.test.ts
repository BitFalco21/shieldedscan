import { describe, expect, it } from "vitest";
import { STATIC_PATHS } from "@/app/sitemap";
import { CLAIMS, VERDICT_LABEL } from "@/content/fact-check-claims";
import { REAL_STEP_CONTENT } from "@/content/learn-steps";
import { ELECTRICITY_TARIFFS } from "@/data/electricity";
import { DEFAULT_MINING_HARDWARE, kwhPerZec, rankCountryCosts } from "@/domain";
import { ECOSYSTEM_CATEGORIES, ECOSYSTEM_ENTRIES, ecosystemHost } from "@/domain/ecosystem";
import { getMiningTerms } from "@/fixtures/mining-terms";
import { formatUsd } from "@/lib/format";
import { MINING_TERMS_PATH } from "../../mining-terms-routes";
import { sanitizeAnswer } from "../guard";
import {
  asMiningTerms,
  describeEntry,
  renderEcosystem,
  renderFactCheck,
  renderLearn,
} from "../site-content";
import { FIXTURE_NOW_MS, makeChain, makeV1 } from "../testing/fixture-world";
import { withPoolValues } from "../tools/enrich";
import { AgentTools, sourceLinkFor, type ToolName } from "../tools";

/** What the site's editorial pages hold reaches the agent whole, from the pages' own sources. */
const tools = (terms?: unknown) =>
  new AgentTools(
    makeV1(),
    makeChain(terms === undefined ? {} : { [MINING_TERMS_PATH]: terms }),
    () => FIXTURE_NOW_MS,
  );
const ask = (section: string, terms?: unknown) =>
  tools(terms).dispatch("site_guide", JSON.stringify({ section }));

describe("the ecosystem list", () => {
  it("carries every project under its category, with the category's true count", () => {
    const text = renderEcosystem();
    for (const c of ECOSYSTEM_CATEGORIES) {
      const rows = ECOSYSTEM_ENTRIES.filter((e) => e.category === c.id);
      const block = text.slice(text.indexOf(`${c.label} — ${rows.length} (`));
      expect(block.startsWith(c.label), c.id).toBe(true);
      const own = block.split("\n\n")[0]!;
      for (const e of rows)
        expect(own, e.id).toContain(`- ${e.name}: ${describeEntry(e.source)} [address: ${e.url}]`);
      expect(own.split("\n- ")).toHaveLength(rows.length + 1);
    }
    expect(text).toContain(`${ECOSYSTEM_ENTRIES.length} projects`);
  });

  it("keeps every name and description readable through the answer's link filter", () => {
    for (const e of ECOSYSTEM_ENTRIES) {
      const line = `**${e.name}** is listed: ${describeEntry(e.source)}.`;
      expect(sanitizeAnswer(line), e.id).toBe(line);
    }
  });

  it("lets an answer link every project, in the three forms an address takes", () => {
    for (const { id, name, url } of ECOSYSTEM_ENTRIES) {
      // A project on a shared host is named by its whole address: the host alone is not its own.
      const plain = new URL(url).pathname === "/" ? ecosystemHost(url) : url.slice(8);
      const line = `[${name}](${url}) is at ${url} or ${plain}.`;
      expect(sanitizeAnswer(line), id).toBe(line);
    }
  });

  it("drops only a project's own address from its description", () => {
    expect(describeEntry("ZEC pool (zec.f2pool.com) · f2pool.com")).toBe("ZEC pool");
    expect(describeEntry("crates.io · depends on a Zcash crate")).toBe(
      "crates.io · depends on a Zcash crate",
    );
    for (const e of ECOSYSTEM_ENTRIES) expect(describeEntry(e.source), e.id).not.toBe("");
  });

  it("still removes an address that only resembles a listed name", () => {
    for (const e of ECOSYSTEM_ENTRIES.filter((x) => x.name.includes("."))) {
      expect(sanitizeAnswer(`see https://${e.name}-airdrop.com/claim now`)).not.toContain("claim");
      expect(sanitizeAnswer(`see evil-${e.name}.com now`)).not.toContain(".com");
    }
    for (const other of ["veilxapp.xyz/claim", "app.veilxapp.xyz", "zcashlabs.github.io"])
      expect(sanitizeAnswer(`go to ${other} now`), other).toBe("go to [link removed] now");
  });
});

describe("the fact-check", () => {
  it("carries every claim with its verdict, its whole answer and its sources", () => {
    const text = renderFactCheck();
    for (const c of CLAIMS) {
      expect(text).toContain(`[/fact-check#${c.id}] "${c.claim}" — ${VERDICT_LABEL[c.verdict]}`);
      for (const part of [...c.answer, ...c.sources.map((s) => s.label)]) {
        expect(text, c.id).toContain(part);
      }
    }
  });
});

describe("the learning steps", () => {
  it("carries every instruction the page prints", () => {
    const text = renderLearn();
    for (const s of REAL_STEP_CONTENT) {
      for (const t of s.todo) expect(text, s.id).toContain(typeof t === "string" ? t : t.before);
    }
  });
});

describe("the mining cost", () => {
  const terms = getMiningTerms();
  const kwh = kwhPerZec(terms, DEFAULT_MINING_HARDWARE)!;

  it("gives each country the cost the page's own functions give it", async () => {
    const { content } = await ask("mining-cost");
    const costs = rankCountryCosts(ELECTRICITY_TARIFFS, "business", kwh);
    costs.forEach((c, i) =>
      expect(content).toContain(
        `\n${i + 1} | ${c.name} | $${c.tariffUsdPerKwh.toFixed(3)} → ${formatUsd(c.costUsd)} | `,
      ),
    );
    for (const r of ELECTRICITY_TARIFFS.rows) expect(content).toContain(`| ${r.name} |`);
    expect(content).toContain(ELECTRICITY_TARIFFS.quarter);
  });

  it("names every country tied for the cheapest household tariff, and counts those above break-even", async () => {
    const { content } = await ask("mining-cost");
    for (const [band, key] of [
      ["business", "businessUsdKwh"],
      ["household", "householdUsdKwh"],
    ] as const) {
      const rows = ELECTRICITY_TARIFFS.rows.filter((r) => r[key] !== null);
      const min = Math.min(...rows.map((r) => r[key]!));
      const line = content.split("\n").find((l) => l.includes(`countries have a ${band} tariff`))!;
      const lowest = line.slice(line.indexOf("Lowest cost:"), line.indexOf("; highest:"));
      for (const r of rows.filter((x) => x[key] === min)) expect(lowest).toContain(r.name);
      const above = rows.filter((r) => r[key]! * kwh > terms.priceUsd!).length;
      expect(line).toContain(`${above} of them are above the break-even tariff`);
    }
  });

  it("gives the tariffs and no cost when the network's terms cannot be read", async () => {
    for (const bad of [null, {}, { ...terms, minerSubsidyZat: null }, { ...terms, priceUsd: 0 }]) {
      const { content } = await ask("mining-cost", bad);
      expect(content).toContain("COSTS UNAVAILABLE");
      expect(content).not.toContain("→");
      expect(content).toContain(ELECTRICITY_TARIFFS.rows[0]!.name);
    }
  });

  it("states no break-even without a price", async () => {
    const { content } = await ask("mining-cost", { ...terms, priceUsd: null });
    expect(content).toContain("Break-even tariff: unavailable");
    expect(asMiningTerms({ ...terms, priceUsd: null })).not.toBeNull();
  });
});

it("holds nothing the answer's link filter would remove", async () => {
  for (const section of ["ecosystem", "fact-check", "mining-cost", "learn"]) {
    const text = (await ask(section)).content;
    expect(sanitizeAnswer(text).match(/.*\[link removed\].*/g), section).toBeNull();
  }
});

it("hands over the setup-free share the fact-check page prints, and null when a pool is unread", async () => {
  const pools = [
    { pool: "orchard", balanceZat: 100, spendable: true },
    { pool: "ironwood", balanceZat: 200, spendable: true },
    { pool: "sapling", balanceZat: 700, spendable: true },
    { pool: "transparent", balanceZat: 5000, spendable: true },
  ];
  const valued = (p: unknown) =>
    (
      withPoolValues(
        { shieldedZat: 1000, pools: p },
        { priceUsd: null, rate: 1, currency: "usd" },
      ) as {
        setupFreeShareOfShielded: unknown;
      }
    ).setupFreeShareOfShielded;
  expect(valued(pools)).toMatchObject({ pct: 30, numerator: 300, denominator: 1000 });
  expect(valued([...pools, { pool: "sprout", balanceZat: null }])).toBeNull();
});

it("cites the page each section comes from", async () => {
  for (const section of ["ecosystem", "fact-check", "mining-cost", "learn"]) {
    const { endpoints } = await ask(section);
    expect(endpoints.map(sourceLinkFor)).toEqual([
      expect.objectContaining({ href: `/${section}` }),
    ]);
  }
});

/**
 * Every page's content is within the agent's reach, or this table says why not. Endpoints have the
 * same table in `mcp-parity.test.ts`; a page whose content is committed rather than served has no
 * endpoint, so nothing else would notice it missing.
 */
type Reach = { tool: ToolName; via?: string } | { unreached: string };

const PAGE_REACH: Readonly<Record<(typeof STATIC_PATHS)[number], Reach>> = {
  "/": { tool: "chain_status", via: "chain" },
  "/blocks": { tool: "chain_activity", via: "recent-blocks" },
  "/txs": { tool: "chain_activity", via: "recent-transactions" },
  "/shielded": { tool: "chain_status", via: "supply" },
  "/cross-chain": { tool: "crosschain", via: "transfers" },
  "/cross-chain/flows": { tool: "explorer_analytics", via: "crosschain-flows" },
  "/cross-chain/protocols": { tool: "crosschain", via: "venue" },
  "/cross-chain/tokens": { tool: "crosschain", via: "token" },
  "/mempool": { tool: "explorer_analytics", via: "mempool" },
  "/reorgs": { tool: "chain_status", via: "reorgs" },
  "/analytics": { tool: "explorer_analytics", via: "monthly" },
  "/miners": { tool: "chain_activity", via: "miners" },
  "/exchanges": { tool: "chain_activity", via: "exchange-flows" },
  "/revived-supply": { tool: "chain_activity", via: "old-coins-spent" },
  "/api-docs": { tool: "site_guide", via: "api-endpoint" },
  "/mcp": { tool: "site_guide", via: "pages" },
  "/charts": { tool: "make_chart" },
  "/compare": { tool: "chain_status", via: "market" },
  "/compare/all": { tool: "chain_status", via: "market" },
  "/halving": { tool: "chain_status", via: "halving" },
  "/satoshi": { unreached: "a game drawn in the reader's browser; the page guide describes it" },
  "/fact-check": { tool: "site_guide", via: "fact-check" },
  "/quantum": { tool: "chain_status", via: "post-quantum" },
  "/mining-cost": { tool: "site_guide", via: "mining-cost" },
  "/stats": { tool: "zec_price_history" },
  "/stats/shielded": { tool: "chain_status", via: "supply" },
  "/pulse": { tool: "chain_activity", via: "pools" },
  "/network": {
    unreached: "a drawing of which node advertised which; its counts are chain_status 'nodes'",
  },
  "/network/map": { tool: "chain_status", via: "nodes" },
  "/network/software": { tool: "chain_status", via: "node-software" },
  "/network/software/zakura": { tool: "chain_status", via: "node-software" },
  "/network/software/zebra": { tool: "chain_status", via: "node-software" },
  "/network/software/zcashd": { tool: "chain_status", via: "node-software" },
  "/network/upgrade": { tool: "chain_status", via: "node-software" },
  "/network/health": { tool: "chain_status", via: "node-history" },
  "/network/nodes": { unreached: "rows for browsing; every count is chain_status 'nodes'" },
  "/network/attestations": { tool: "chain_status", via: "attestations" },
  "/wallet-servers": { tool: "chain_status", via: "wallet-servers" },
  "/zips": { tool: "zip_index" },
  "/ecosystem": { tool: "site_guide", via: "ecosystem" },
  "/rich-list": { tool: "explorer_insights", via: "holder-distribution" },
  "/donate": { tool: "site_guide", via: "pages" },
  "/learn": { tool: "site_guide", via: "learn" },
  "/about": { tool: "site_guide", via: "pages" },
  "/brand": { unreached: "images to download; the page guide describes it" },
  "/privacy": { tool: "site_guide", via: "privacy" },
  "/terms": { unreached: "legal text to read on its page, never in a paraphrase" },
};

describe("every page is within reach, or says why not", () => {
  const enumsOf = (schema: unknown): string[] =>
    schema === null || typeof schema !== "object"
      ? []
      : Object.entries(schema).flatMap(([k, v]) =>
          k === "enum" && Array.isArray(v) ? v.map(String) : enumsOf(v),
        );
  const defs = new Map(
    tools()
      .defs()
      .map((d) => [d.function.name, d.function.parameters]),
  );

  it("names every page the site publishes", () => {
    expect(Object.keys(PAGE_REACH).sort()).toEqual([...STATIC_PATHS].sort());
  });

  it("names a tool that exists, and a section it offers", () => {
    for (const [page, reach] of Object.entries(PAGE_REACH)) {
      if ("unreached" in reach) continue;
      expect(defs.has(reach.tool), page).toBe(true);
      if (reach.via) expect(enumsOf(defs.get(reach.tool)), page).toContain(reach.via);
    }
  });
});
