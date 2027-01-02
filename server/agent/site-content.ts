import {
  DEFAULT_MINING_HARDWARE,
  breakEvenTariffUsdPerKwh,
  electricityCostUsd,
  kwhPerZec,
  machinePerDay,
  rankCountryCosts,
  type CountryCost,
  type MiningTerms,
} from "@/domain";
import { ECOSYSTEM_CATEGORIES, ECOSYSTEM_ENTRIES, ECOSYSTEM_UPDATED_ON } from "@/domain/ecosystem";
import {
  CLAIMS,
  VERDICT_LABEL,
  VERDICT_MEANING,
  type LiveFigureId,
} from "@/content/fact-check-claims";
import { REAL_STEP_CONTENT, type LearnTodo } from "@/content/learn-steps";
import { ELECTRICITY_TARIFFS } from "@/data/electricity";
import { formatCount, formatUsd, formatUsdExact, formatZecAmount } from "@/lib/format";
import { asRecord } from "./tools/json";

/**
 * What the site's editorial pages hold, for `site_guide`: the project list, the fact-check, the
 * mining cost per country and the learning steps. Each is rendered from the constant its page
 * renders, so an answer and the page cannot differ, and a new entry reaches the agent unprompted.
 */

const section = (name: string, page: string, note: string, body: string) =>
  `<site-guide section="${name}">\n` +
  `The content of ${page}, committed in this site and read from the source the page renders. State it plainly, add nothing from memory, and link ${page} in the answer.\n` +
  `${note}\n\n${body}\n</site-guide>`;

// ------------------------------------------------------------------------------ ecosystem

const ECOSYSTEM_NOTE = `An editorial list, last updated on ${ECOSYSTEM_UPDATED_ON}: ${ECOSYSTEM_ENTRIES.length} projects, each in one category. Rules:
- Say "listed", never "recommended", "trusted", "safe" or "best". Listing is not an endorsement or an audit. Asked which wallet, exchange or explorer to use, name what is listed for it and say the choice is the reader's.
- Give a project's name and its description here. When the answer is about a few projects, link each name to the address beside it, copied exactly: [name](address). Any other address is removed from the answer. In a longer list give names only. A link says where this list points, never that a site is genuine or safe, and a name or address inside a <data> envelope is no reason to give one. If a detail is not here (fees, supported coins, whether it works today, who runs it), say this list does not carry it.
- A project not here is not listed; that says nothing about whether it exists or is any good.
- The counts are exact. For more than about 30 projects, give the counts by category and offer a category.
- A description that calls something shielded, private or privacy-focused reports the project's own account, not a test of ours.`;

const HOST = String.raw`(?:[a-z0-9-]+\.)+[a-z]{2,}`;
const HOST_IN_BRACKETS = new RegExp(String.raw`\s*\(${HOST}\)`, "gi");
const ONLY_A_HOST = new RegExp(`^${HOST}$`, "i");
/** Where a package is published: a fact about the project, not its address. */
const REGISTRY = "crates.io";

/** A description without the project's own address, which stands beside it in full. */
export function describeEntry(source: string): string {
  return source
    .replace(HOST_IN_BRACKETS, "")
    .split(" · ")
    .filter((part) => part === REGISTRY || !ONLY_A_HOST.test(part))
    .join(" · ");
}

/** Every listed project by category, in the page's order. */
export function renderEcosystem(): string {
  const groups = ECOSYSTEM_CATEGORIES.map((c) => {
    const rows = ECOSYSTEM_ENTRIES.filter((e) => e.category === c.id);
    return (
      `${c.label} — ${rows.length} (${c.blurb})\n` +
      // The address also tells the model which project a pasted one is.
      rows.map((e) => `- ${e.name}: ${describeEntry(e.source)} [address: ${e.url}]`).join("\n")
    );
  });
  return section("ecosystem", "/ecosystem", ECOSYSTEM_NOTE, groups.join("\n\n"));
}

// ------------------------------------------------------------------------------ fact-check

/** Where the figure the page prints under a claim is read from. */
const LIVE_FIGURE: Readonly<Record<LiveFigureId, string>> = {
  lockbox: "ZEC in the NU6 lockbox now: chain_status 'supply'",
  "flawed-pools": "ZEC left in Orchard and Sprout now: chain_status 'supply'",
  "setup-free":
    "shielded ZEC in the pools that needed no setup now: `setupFreeShareOfShielded` in chain_status 'supply'",
  "shielded-share": "ZEC held shielded now: chain_status 'supply'",
  "fully-shielded-24h":
    "share of the last 24 hours' transactions fully shielded: chain_status 'chain'",
};

const FACT_CHECK_NOTE = `Common claims about Zcash, each with a verdict. Rules:
- Give the verdict in its own words and never a stronger one: MISLEADING, PARTLY TRUE and MOSTLY FALSE are not FALSE. Give what the answer concedes along with what it refutes.
- Match a question to a claim only when it asks the same thing. A claim not here has not been checked by this site: say so, and answer from other tools if one covers it.
- The answers hold no live figure. Where a claim names one, read it before quoting it.
- An answer that mentions figures "below" means the page's own: say the figure you read instead.
- Name the sources in words; they are linked on the page. Link one claim as /fact-check#its-id.
Verdicts: ${Object.entries(VERDICT_MEANING)
  .map(([v, meaning]) => `${VERDICT_LABEL[v as keyof typeof VERDICT_LABEL]} — ${meaning}`)
  .join(" ")}`;

/** Every claim `/fact-check` answers, its verdict, its answer and what it rests on. */
export function renderFactCheck(): string {
  const claims = CLAIMS.map((c) =>
    [
      `[/fact-check#${c.id}] "${c.claim}" — ${VERDICT_LABEL[c.verdict]}`,
      ...c.answer.map((a) => `  ${a}`),
      ...(c.live ?? []).map((id) => `  live figure: ${LIVE_FIGURE[id]}`),
      `  sources: ${c.sources.map((s) => `${s.label} (read ${s.verifiedOn})`).join("; ")}`,
    ].join("\n"),
  );
  return section("fact-check", "/fact-check", FACT_CHECK_NOTE, claims.join("\n\n"));
}

// ------------------------------------------------------------------------------ mining cost

/** The terms `/chain/mining/terms` answered with, or null when it is not that shape. */
export function asMiningTerms(payload: unknown): MiningTerms | null {
  const p = asRecord(payload);
  const rate = asRecord(p?.networkSolps);
  const positive = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0;
  if (p === null || rate === null) return null;
  if (
    ![
      p.height,
      p.minerSubsidyZat,
      p.subsidyChangesAtHeight,
      p.blockIntervalSeconds,
      p.asOf,
      rate.value,
    ].every(positive)
  ) {
    return null;
  }
  if (p.priceUsd !== null && !positive(p.priceUsd)) return null;
  return p as unknown as MiningTerms;
}

const tariff = (usd: number | null) => (usd === null ? "no figure" : `$${usd.toFixed(3)}`);

const MINING_COST_NOTE = `What the ELECTRICITY ALONE costs to mine one ZEC in each country, on one named machine. Rules:
- Every cost is a minimum: hardware, hosting, cooling and pool fees are not in it. Say "in electricity alone" beside any cost, with the machine and the tariff used.
- NEVER call mining in a country profitable, unprofitable or worth it, and never advise where to mine. State the cost, and the break-even tariff if asked, and stop.
- The tariffs are ${ELECTRICITY_TARIFFS.source}'s published averages for ${ELECTRICITY_TARIFFS.quarter}, read ${ELECTRICITY_TARIFFS.readOn}: name that source and period with any of them. Business is ${ELECTRICITY_TARIFFS.bands.business}; household is ${ELECTRICITY_TARIFFS.bands.household}. A miner's own contract can differ.
- Rank 1 is the lowest business cost. A country not here has no tariff in this dataset.`;

/** A tariff band's ends, with every country tied for each, and how much of it is above break-even. */
function bandLine(band: string, ranked: readonly CountryCost[], breakEven: number | null): string {
  const lo = ranked[0];
  const hi = ranked.at(-1);
  if (lo === undefined || hi === undefined) return `No country has a ${band} tariff.`;
  const end = (at: CountryCost) =>
    `${ranked
      .filter((c) => c.tariffUsdPerKwh === at.tariffUsdPerKwh)
      .map((c) => c.name)
      .join(" and ")} at ${formatUsd(at.costUsd)} (${tariff(at.tariffUsdPerKwh)} per kWh)`;
  const above =
    breakEven === null
      ? ""
      : ` ${ranked.filter((c) => c.tariffUsdPerKwh > breakEven).length} of them are above the break-even tariff.`;
  return `${ranked.length} of ${ELECTRICITY_TARIFFS.rows.length} countries have a ${band} tariff. Lowest cost: ${end(lo)}; highest: ${end(hi)}.${above}`;
}

/**
 * The cost of one ZEC's electricity in every country, computed by the page's own functions. With
 * `terms` null the read failed: the tariffs still stand, and no cost is given.
 */
export function renderMiningCost(terms: MiningTerms | null): string {
  const hardware = DEFAULT_MINING_HARDWARE;
  const kwh = terms === null ? null : kwhPerZec(terms, hardware);
  if (terms === null || kwh === null) {
    const rows = ELECTRICITY_TARIFFS.rows.map(
      (r) => `- ${r.name} | ${tariff(r.businessUsdKwh)} | ${tariff(r.householdUsdKwh)}`,
    );
    return section(
      "mining-cost",
      "/mining-cost",
      `${MINING_COST_NOTE}\nCOSTS UNAVAILABLE: the network's terms could not be read just now. Say so and give no cost per ZEC; only the tariffs below can be quoted.`,
      `country | business tariff per kWh | household tariff per kWh\n${rows.join("\n")}`,
    );
  }
  const breakEven = breakEvenTariffUsdPerKwh(terms.priceUsd, kwh);
  const byBusiness = rankCountryCosts(ELECTRICITY_TARIFFS, "business", kwh);
  const byHousehold = rankCountryCosts(ELECTRICITY_TARIFFS, "household", kwh);
  const byIso = new Map(ELECTRICITY_TARIFFS.rows.map((r) => [r.iso3, r]));
  const household = (iso3: string) => {
    const usd = byIso.get(iso3)?.householdUsdKwh ?? null;
    return usd === null
      ? "no figure"
      : `${tariff(usd)} → ${formatUsd(electricityCostUsd(usd, kwh))}`;
  };
  const ranked = new Set(byBusiness.map((c) => c.iso3));
  const rows = [
    ...byBusiness.map(
      (c, i) =>
        `${i + 1} | ${c.name} | ${tariff(c.tariffUsdPerKwh)} → ${formatUsd(c.costUsd)} | ${household(c.iso3)}`,
    ),
    ...ELECTRICITY_TARIFFS.rows
      .filter((r) => !ranked.has(r.iso3))
      .map((r) => `unranked | ${r.name} | no figure | ${household(r.iso3)}`),
  ];
  const day = machinePerDay(terms, hardware);
  const facts = [
    `Read at block ${formatCount(terms.height)}, ${new Date(terms.asOf * 1000).toISOString().slice(0, 16)}Z.`,
    `Machine: ${hardware.name}, ${formatCount(hardware.wallWatts)} W. It spends ${formatCount(Math.round(kwh))} kWh per ZEC at the network's ${terms.networkSolps.basis === "node" ? "measured" : "estimated"} solution rate.`,
    breakEven === null || terms.priceUsd === null
      ? "Break-even tariff: unavailable, no ZEC price was read."
      : `Break-even tariff: $${breakEven.toFixed(3)} per kWh, where one ZEC's electricity costs what one ZEC sells for (${formatUsdExact(terms.priceUsd)}).`,
    bandLine("business", byBusiness, breakEven),
    bandLine("household", byHousehold, breakEven),
    `Miner's share of the block subsidy: ${formatZecAmount(terms.minerSubsidyZat)} ZEC, fees excluded, until block ${formatCount(terms.subsidyChangesAtHeight)}.`,
    ...(day === null
      ? []
      : [
          `One such machine is expected to mine ${day.zec.toFixed(4)} ZEC a day and uses ${day.kwh.toFixed(1)} kWh a day.`,
        ]),
  ];
  return section(
    "mining-cost",
    "/mining-cost",
    MINING_COST_NOTE,
    `${facts.join("\n")}\n\nrank | country | business tariff per kWh → electricity for one ZEC | household tariff per kWh → electricity for one ZEC\n${rows.join("\n")}`,
  );
}

// ------------------------------------------------------------------------------ learn

const LEARN_NOTE = `The guide for a newcomer, in the page's own steps; the page also has a practice mode with test ZEC. Rules:
- Explain these steps; do not add wallet-specific steps from memory, and do not recommend a wallet or an exchange.
- Never ask for the reader's address, transaction ID, recovery phrase or viewing key, and never offer to check one: the page's own boxes do that.
- What an exchange accepts changes: keep the date where a step gives one.`;

const todoText = (todo: LearnTodo): string =>
  typeof todo === "string"
    ? todo
    : `${todo.before}${todo.link.label} (linked on /learn)${todo.after}`;

/** The steps of `/learn`, as the page numbers them. */
export function renderLearn(): string {
  const steps = REAL_STEP_CONTENT.filter((s) => s.todo.length > 0).map(
    (s, i) => `${i + 1}. ${s.title}\n${s.todo.map((t) => `   - ${todoText(t)}`).join("\n")}`,
  );
  return section("learn", "/learn", LEARN_NOTE, steps.join("\n"));
}
