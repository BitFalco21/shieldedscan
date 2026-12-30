import { describe, expect, it } from "vitest";
import { ADDRESS_LABELS, MINING_POOL_LABELS } from "@/domain";
import { DONATION_ADDRESS } from "@/lib/donation";
import { formatZec } from "@/lib/format";
import { STATIC_PATHS } from "@/app/sitemap";
import { API_GROUPS } from "@/api-catalogue";
import { AGENT_HOST_NAME } from "@/lib/agent";
import { apiBaseUrl } from "@/lib/site";
import {
  MAX_LISTED_PER_NAME,
  SITE_PAGES,
  apiEndpoints,
  findApiEndpoint,
  renderApiEndpointSection,
  renderPages,
  renderPrivacy,
  renderLabels,
  asLabelledBalances,
} from "../site-guide";
import {
  PRIVACY_CLOUDFLARE,
  PRIVACY_CLOUDFLARE_INTRO,
  PRIVACY_CORRECTION,
  PRIVACY_LEGAL_BASIS,
  PRIVACY_NOT_DONE,
  PRIVACY_OPERATOR,
  PRIVACY_PROCESSED,
  PRIVACY_PROCESSED_INTRO,
  PRIVACY_PROCESSORS,
  PRIVACY_PROCESSORS_INTRO,
  PRIVACY_PROCESSORS_OUTRO,
  PRIVACY_RIGHTS,
  PRIVACY_SUMMARY,
  PRIVACY_TOR,
  PRIVACY_TOR_INTRO,
  plainPrivacyText,
  privacyEgressFor,
} from "@/content/privacy-facts";
import { AgentTools, sourceLinkFor } from "../tools";
import {
  ADDRESS_INFO,
  makeChain,
  makeV1,
  FIXTURE_NOW_MS,
  LABELLED_BALANCES_FIXTURE,
} from "../testing/fixture-world";

const tools = () => new AgentTools(makeV1(), makeChain(), () => FIXTURE_NOW_MS);
const ask = (args: Record<string, unknown>) => tools().dispatch("site_guide", JSON.stringify(args));

describe("the donation address", () => {
  /*
   * The donation address is a committed constant — the same one /donate renders and the QR
   * generator round-trips — so the guide must carry it in full rather than answering "what's the
   * address?" with a path to type.
   */
  it("is in the payload, in full", () => {
    const out = renderPages();
    expect(out).toContain(DONATION_ADDRESS);
    // Never a truncated form: the elision other long identifiers get would be catastrophic here,
    // because a corrupted address loses money irrecoverably.
    expect(out).not.toContain(`${DONATION_ADDRESS.slice(0, 12)}…`);
  });

  it("travels with the instruction that makes it safe to quote", () => {
    const out = renderPages();
    expect(out).toMatch(/never elided, abbreviated or re-typed from memory/);
    // The reader must always get a canonical copy to check against.
    expect(out).toMatch(/link \/donate in the same answer/);
  });
});

describe("the page guide", () => {
  /**
   * The guide is keyed off the list the site publishes, so a page cannot ship without the guide
   * gaining a line. The failure this prevents is silent: an undescribed page never appears in an
   * answer, which a reader cannot tell from the page not existing.
   */
  it("describes every path the sitemap publishes", () => {
    for (const path of STATIC_PATHS) {
      expect(SITE_PAGES[path], `no site-guide entry for ${path}`).toBeDefined();
      expect(SITE_PAGES[path]!.what.length, `${path}'s description is too thin`).toBeGreaterThan(
        25,
      );
    }
  });

  it("describes no page the sitemap does not publish", () => {
    // The inverse: `/v1` is deliberately out of the nav and the sitemap, and
    // describing one to a visitor is the same act as listing it for indexing.
    const listed = new Set<string>([...STATIC_PATHS, "/ai-agent"]);
    for (const path of Object.keys(SITE_PAGES)) {
      expect(listed.has(path), `${path} is described but not published`).toBe(true);
    }
  });

  it("renders every published page with a relative link and no absolute URL", () => {
    const out = renderPages();
    for (const path of STATIC_PATHS) expect(out).toContain(`- ${path} —`);
    expect(out).toContain("/ai-agent —");
    // A full URL in the guide invites one in the answer, where a relative path is what every other
    // citation uses and what works on both deployments.
    expect(out).not.toMatch(/https?:\/\//);
  });

  it("cites the site itself, through the real resolver", async () => {
    const result = await ask({ section: "pages" });
    expect(result.content).toContain('<site-guide section="pages">');
    expect(result.endpoints.length).toBe(1);
    expect(sourceLinkFor(result.endpoints[0]!)).toEqual({ label: "the explorer", href: "/" });
  });
});

describe("the API endpoint catalogue", () => {
  it("reads the same catalogue /api-docs renders, not a copy of it", () => {
    // One array, two consumers: the agent and the reference page cannot disagree about a parameter.
    expect(apiEndpoints().length).toBe(API_GROUPS.flatMap((g) => g.endpoints).length);
    expect(apiEndpoints().length).toBeGreaterThan(20);
  });

  it("finds an endpoint by path, by bare word, by id and by a real example URL", () => {
    expect(findApiEndpoint("/v1/blocks")?.path).toBe("/v1/blocks");
    expect(findApiEndpoint("blocks")?.path).toBe("/v1/blocks");
    expect(findApiEndpoint("GET /v1/blocks")?.path).toBe("/v1/blocks");
    // A visitor pastes a URL with the parameter filled in; the catalogue holds the template.
    expect(findApiEndpoint("/v1/blocks/3428150")?.path).toBe("/v1/blocks/{heightOrHash}");
  });

  it("returns null rather than the nearest match for something that does not exist", () => {
    // Answering about the wrong endpoint is worse than answering about none: a developer writes
    // code against whichever one is described.
    expect(findApiEndpoint("/v1/linkability")).toBeNull();
    expect(findApiEndpoint("viewing-key")).toBeNull();
    expect(findApiEndpoint("")).toBeNull();
  });

  it("answers a miss with the complete real list, never an apology alone", async () => {
    const result = await ask({ section: "api-endpoint", endpoint: "/v1/linkability" });
    expect(result.content).toMatch(/No catalogued endpoint matches/);
    // Every path in the reply is one that exists, which is what makes this a safe answer to an
    // invented endpoint name.
    expect(result.content).toContain("/v1/blocks");
    expect(result.content).toContain("/v1/supply");
  });

  it("hands over the parameters, a pinned example and a runnable curl", async () => {
    const result = await ask({ section: "api-endpoint", endpoint: "blocks" });
    expect(result.content).toContain("GET /v1/blocks");
    expect(result.content).toMatch(/example request: curl/);
    expect(result.content).toMatch(/example response:/);
    expect(result.content).toMatch(/Contract conventions/);
    expect(sourceLinkFor(result.endpoints[0]!)).toEqual({
      label: "API reference",
      href: "/api-docs",
    });
  });
});

describe("the name lookup endpoint", () => {
  // The catalogue's example is a real registration. Beside a question about another name, its
  // address is one Zeno could hand over as the answer.
  it.each(["/v1/names/zenith", "/v1/names/{name}", "zcash-name"])(
    "never puts an address in front of the model for %s",
    async (endpoint) => {
      const { content } = await ask({ section: "api-endpoint", endpoint });
      expect(content).toContain("GET /v1/names/{name}");
      expect(content).not.toMatch(/\bu1[a-z0-9]{8,}/);
      expect(content).toMatch(/you do not look names up/i);
    },
  );

  it("keeps the example for every other endpoint", () => {
    for (const e of apiEndpoints().filter((x) => x.id !== "zcash-name")) {
      expect(renderApiEndpointSection(e.path), e.id).toContain(e.exampleResponse);
    }
  });
});

describe("the live API descriptor", () => {
  /**
   * The API section fetches the live descriptor, which publishes the rate limits keyless at `GET
   * /v1` and is pinned to the real Caddy zones.
   */
  it("fetches the descriptor and hands over the rate limits", async () => {
    const result = await ask({ section: "api" });
    expect(result.endpoints).toEqual(["GET /v1"]);
    expect(result.content).toContain('"perIpBurst"');
    expect(result.content).toContain('"perIpSustained"');
    expect(result.content).toContain('"globalCeiling"');
  });

  it("tells the model a window belongs to every limit", async () => {
    // "20 per second per IP" and "20 per second" are different claims, and the second is the one a
    // model reaches for. The note carries the distinction because the key names do not:
    // `perIpBurst` says whose it is but not over what.
    const result = await ask({ section: "api" });
    expect(result.content).toMatch(/per SECOND/);
    expect(result.content).toMatch(/per MINUTE/);
    expect(result.content).toMatch(/shared by everyone/);
  });

  it("frames the absent daily cap as a decision, not a missing figure", async () => {
    const result = await ask({ section: "api" });
    expect(result.content).toMatch(/deliberately NO daily cap/);
    expect(result.content).toMatch(/refusal rather than as an unknown/);
  });

  it("says the endpoint list is complete, which is what makes an absence conclusive", async () => {
    const result = await ask({ section: "api" });
    expect(result.content).toMatch(/complete list/);
  });

  it("cites the reference page a human can open, not the JSON it read", async () => {
    const result = await ask({ section: "api" });
    expect(sourceLinkFor(result.endpoints[0]!)).toEqual({
      label: "API reference",
      href: "/api-docs",
    });
  });
});

describe("site_guide arguments", () => {
  it("rejects an unknown section without dispatching", async () => {
    const result = await ask({ section: "endpoints" });
    expect(result.content).toMatch(/^invalid arguments for site_guide/);
    expect(result.endpoints).toEqual([]);
  });

  it("rejects a missing section rather than defaulting to one", async () => {
    for (const bad of [{}, { section: "" }, { section: 3 }]) {
      const result = await tools().dispatch("site_guide", JSON.stringify(bad));
      expect(result.content).toMatch(/^invalid arguments for site_guide/);
    }
  });

  it("answers both committed sections with no working data surface behind them", async () => {
    // These two return before any dispatch: they read constants in this repo, so nothing can fail
    // and there is no `<unavailable>` path.
    const dead = { request: () => new Response("no", { status: 503 }) };
    const offline = new AgentTools(dead, dead);
    expect((await offline.dispatch("site_guide", '{"section":"pages"}')).content).toContain(
      "/shielded",
    );
    expect(
      (await offline.dispatch("site_guide", '{"section":"api-endpoint","endpoint":"blocks"}'))
        .content,
    ).toContain("/v1/blocks");
  });
});

describe("the tool definition", () => {
  it("carries the words a visitor asks limits in", () => {
    const def = tools()
      .defs()
      .find((d) => d.function.name === "site_guide");
    expect(def).toBeDefined();
    // A description is the only thing routing a question to the data, so it must contain the words
    // a visitor uses — "requests per second", "privacy policy" — not just "descriptor" or
    // "contract".
    for (const word of [
      /RATE LIMITS/i,
      /requests per second/i,
      /keys/i,
      /throttling/i,
      /privacy/i,
      /logging/i,
      /IP address/i,
      /cookies/i,
    ]) {
      expect(def!.function.description, `description omits ${String(word)}`).toMatch(word);
    }
    expect(def!.function.parameters.properties.section).toMatchObject({
      enum: [
        "api",
        "api-endpoint",
        "pages",
        "coverage",
        "privacy",
        "labels",
        "ecosystem",
        "fact-check",
        "mining-cost",
        "learn",
      ],
    });
  });
});

describe("the privacy policy section", () => {
  /**
   * The answers this section prevents, quoted so the test reads against them: claims that "no third
   * party ever sees your request", that "no request for your IP ever leaves this site's own
   * server", and an invented "48-hour rolling purge" of an access log. The first inverts the page's
   * most consequential disclosure; the rest are invented, and the page states no retention window
   * on purpose.
   */
  const privacy = () => renderPrivacy();

  it("carries every claim the page renders, in the page's own words", () => {
    const out = privacy();
    const claims = [
      ...PRIVACY_NOT_DONE,
      ...PRIVACY_CLOUDFLARE,
      ...PRIVACY_PROCESSED,
      ...PRIVACY_TOR,
      ...PRIVACY_PROCESSORS,
      ...privacyEgressFor(true),
      PRIVACY_OPERATOR,
    ];
    for (const claim of claims) {
      expect(out, `${claim.id}: label missing from the guide`).toContain(claim.label);
      expect(out, `${claim.id}: body missing from the guide`).toContain(
        plainPrivacyText(claim.body),
      );
    }
    for (const prose of [
      PRIVACY_SUMMARY,
      PRIVACY_CLOUDFLARE_INTRO,
      PRIVACY_CORRECTION,
      PRIVACY_PROCESSED_INTRO,
      PRIVACY_LEGAL_BASIS,
      PRIVACY_PROCESSORS_INTRO,
      PRIVACY_PROCESSORS_OUTRO,
      PRIVACY_TOR_INTRO,
      ...PRIVACY_RIGHTS,
    ]) {
      expect(out, `paragraph missing: ${prose.slice(0, 40)}…`).toContain(plainPrivacyText(prose));
    }
  });

  it("names the three processors and what Netlify records", () => {
    // Cloudflare carries every website request; netcup runs the server in Vienna; Netlify records
    // the requests its standby copy serves, and no customer can switch that off.
    const out = privacy();
    expect(out).toContain("Cloudflare");
    expect(out).toContain("Netlify");
    expect(out).toContain("netcup");
    expect(out).toMatch(/including the IP address it came from/);
    expect(out).toMatch(/no customer can switch off/);
  });

  it("never lets the agent say this site has no cookies", () => {
    const out = privacy();
    expect(out).toMatch(/NEVER say that this site has no cookies/);
    expect(out).toContain("cf_clearance");
    // The page list is the other place an answer about privacy can start from.
    const page = SITE_PAGES["/privacy"];
    expect(page?.what).toMatch(/Cloudflare[^.]*sets cookies/);
  });

  it("forbids the inversion and the invented figure, in as many words", () => {
    const out = privacy();
    expect(out).toMatch(/NEVER say that no third party handles a request/);
    expect(out).toMatch(/NEVER state a retention period/);
    // It says what to answer instead, because a bare prohibition is how a gap gets filled.
    expect(out).toMatch(/The page states no retention window/);
  });

  it("says who sees a lookup over Tor, and what carries a question to the agent", () => {
    const out = privacy();
    expect(out).toMatch(/looked up over Tor, open with yes/);
    expect(out).toContain(AGENT_HOST_NAME);
    expect(out).toMatch(/question put to you NEVER passes through Cloudflare/);
  });

  it("states no retention figure of its own", () => {
    // The prohibition would be worthless if the payload beneath it carried a retention figure — the
    // page's assertion, applied to the text the model reads.
    expect(privacy()).not.toMatch(
      /\b\d+\s*(?:-|\s)?(?:hour|day|week|month)s?\b[^.]{0,40}(?:log|purge|retention|retain|delete|discard)/i,
    );
  });

  it("keeps the scope on the no-access-logs claim", () => {
    // "This project's own servers keep no access logs" is true; "no access logs" is not, and the
    // scope words are what must survive.
    expect(privacy()).toContain("This project’s own servers keep no access logs.");
  });

  it("carries no URL but this site's own API host, and cites the page a reader can open", async () => {
    const out = privacy();
    // Link targets are stripped: a URL in a payload is a URL a model may quote, and `guard.ts`
    // allowlists what an answer may link. The one absolute URL kept is this site's API host, which
    // is the subject of a claim (where the /api-docs playground sends requests) rather than a link
    // target, and it is on the allowlist.
    const urls = (out.match(/https?:\/\/[^\s`)]+/g) ?? []).map((u) => u.replace(/[.,]$/, ""));
    expect([...new Set(urls)]).toEqual([apiBaseUrl]);
    expect(out).toContain("/privacy");
    const result = await ask({ section: "privacy" });
    expect(result.content).toContain('<site-guide section="privacy">');
    expect(sourceLinkFor(result.endpoints[0]!)).toEqual({
      label: "privacy policy",
      href: "/privacy",
    });
  });

  it("answers with no working data surface behind it", async () => {
    // Committed constants, like 'pages' and 'coverage': nothing to dispatch and nothing to fail.
    const dead = { request: () => new Response("no", { status: 503 }) };
    const offline = new AgentTools(dead, dead);
    expect((await offline.dispatch("site_guide", '{"section":"privacy"}')).content).toContain(
      "netcup",
    );
  });
});

describe("the labels section", () => {
  /*
   * A label is otherwise reachable only from its address; this section makes the label table
   * reachable from a name, with each address's balance, so an entity question is one read.
   */
  const AT = "2026-10-09T12:00:00.000Z";
  const withBalances = renderLabels(LABELLED_BALANCES_FIXTURE, AT);
  const withoutBalances = renderLabels(null, AT);

  it("lists every labelled address under the name the pages print, in both modes", () => {
    for (const text of [withBalances, withoutBalances]) {
      const perName = new Map<string, number>();
      for (const label of Object.values(ADDRESS_LABELS))
        perName.set(label.name, (perName.get(label.name) ?? 0) + 1);
      for (const [address, label] of Object.entries(ADDRESS_LABELS)) {
        // A name on more addresses than the guide lists is stated as a count instead.
        const count = perName.get(label.name)!;
        if (count > MAX_LISTED_PER_NAME) {
          expect(text).toContain(`- "${label.name}": ${count} addresses`);
          continue;
        }
        // The address sits on its name's line, or on a line below it before the next name.
        const at = text.indexOf(address);
        expect(at, address).toBeGreaterThan(-1);
        const head = text.lastIndexOf('- "', at);
        expect(text.slice(head, at), address).toContain(`"${label.name}"`);
      }
      const all = Object.keys(ADDRESS_LABELS).length + Object.keys(MINING_POOL_LABELS).length;
      expect(text).toContain(`${all} labelled addresses in all`);
    }
  });

  it("prints each address's balance and rank beside it, with the height ranks are as of", () => {
    for (const item of LABELLED_BALANCES_FIXTURE.items) {
      const line = withBalances.split("\n").find((l) => l.includes(item.address));
      if (line === undefined && ADDRESS_LABELS[item.address]?.name === "Hyperunit Deposit")
        continue;
      expect(line, item.address).toContain(formatZec(item.balanceZat));
      if (item.rank === null) expect(line, item.address).not.toContain("rank");
      else expect(line, item.address).toContain(`rank ${item.rank} on the transparent rich list`);
    }
    expect(withBalances).toContain(`as of block ${LABELLED_BALANCES_FIXTURE.rankAsOfHeight}`);
    expect(withBalances).toContain(`read at ${AT}`);
  });

  it("states a failed read and prints no balance in its place", () => {
    expect(withoutBalances).toContain("BALANCES UNAVAILABLE");
    expect(withoutBalances).not.toMatch(/\d ZEC/);
  });

  it("says a balance is transparent and a wallet's total, not one holder's", () => {
    expect(withBalances).toMatch(/TRANSPARENT balance and a wallet's total/);
  });

  it("files the exploit addresses as flagged, and names who flagged them", () => {
    const flaggedPart = withBalances.slice(
      withBalances.indexOf("Addresses flagged"),
      withBalances.indexOf("Other named addresses"),
    );
    expect(flaggedPart).toContain("t1WgMdtND8NF7NDUuYmq8MpMj1NTCXkMDVG");
    expect(flaggedPart).toContain('"BitGet Exploit Sept 2026"');
    expect(flaggedPart).toContain("flagged by ZachXBT");
    expect(flaggedPart).not.toContain("Binance Cold Wallet");
  });

  it("carries no URL, which the answer sanitiser would strip anyway", () => {
    expect(withBalances).not.toMatch(/https?:\/\//);
  });

  it("forbids extending a label to an address it does not list", () => {
    expect(withBalances).toMatch(/Never extend it to another address/);
  });

  it("does not let an absent label answer whether an incident happened", () => {
    // Absence from the label table means unlabelled, never "did not occur", so a bare "No." about
    // an incident is a claim the table cannot support.
    expect(withBalances).toMatch(/never answer "no" to whether an incident happened/);
  });

  it("reads the balances /v1/labels serves", async () => {
    const served = await (await makeV1().request("/v1/labels")).json();
    expect(asLabelledBalances(served)).toEqual(LABELLED_BALANCES_FIXTURE);
  });

  it("leaves one address's own rank to its own query in the same fixture world", async () => {
    // The labels read and the one-address standing name the same two tables; answering the first
    // must not answer the second, or every fixture address loses its rank.
    const t = new AgentTools(makeV1(), makeChain(), () => FIXTURE_NOW_MS);
    const result = await t.dispatch(
      "lookup_address",
      JSON.stringify({ address: ADDRESS_INFO.address }),
    );
    expect(result.content).toMatch(/"rank": 4127/);
  });

  it("rejects a malformed balances payload whole, rather than printing what parsed", () => {
    const [first, ...rest] = LABELLED_BALANCES_FIXTURE.items;
    for (const bad of [
      null,
      { labels: [] },
      { rankHeight: 1, labels: "no" },
      { rankHeight: 1, labels: [{ ...first, balanceZat: -1 }, ...rest] },
      { rankHeight: 1, labels: [{ ...first, balanceZat: "5" }, ...rest] },
      { rankHeight: 1, labels: [{ ...first, rank: 0 }, ...rest] },
    ]) {
      expect(asLabelledBalances(bad), JSON.stringify(bad).slice(0, 80)).toBeNull();
    }
  });

  it("is dispatched as a site_guide section, citing the balances it read", async () => {
    const t = new AgentTools(makeV1(), makeChain(), () => FIXTURE_NOW_MS);
    const result = await t.dispatch("site_guide", JSON.stringify({ section: "labels" }));
    expect(result.content).toContain('<site-guide section="labels">');
    expect(result.content).toContain(formatZec(LABELLED_BALANCES_FIXTURE.items[0]!.balanceZat));
    expect(result.endpoints).toEqual(["site:labels", "GET /v1/labels"]);
    expect(sourceLinkFor("site:labels")).toBeNull();
  });

  it("still serves the table when the balances read fails, and cites only the table", async () => {
    const t = new AgentTools(makeV1({ labelledBalances: null }), makeChain(), () => FIXTURE_NOW_MS);
    const result = await t.dispatch("site_guide", JSON.stringify({ section: "labels" }));
    expect(result.content).toContain("BALANCES UNAVAILABLE");
    expect(result.endpoints).toEqual(["site:labels"]);
  });
});
