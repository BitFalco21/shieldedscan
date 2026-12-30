import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { classifySearchQuery } from "@/domain/search";
import { PrivacyPage, egressTitle } from "../PrivacyPage";
import { PrivacyText } from "../PrivacyText";
import {
  PRIVACY_CLOUDFLARE,
  PRIVACY_CLOUDFLARE_INTRO,
  PRIVACY_CORRECTION,
  PRIVACY_EGRESS,
  PRIVACY_EGRESS_INTRO,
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
  type PrivacyClaim,
} from "@/content/privacy-facts";

/**
 * The page and the agent's guide read one copy of these claims, `privacy-facts.ts`; this is
 * the page half. A second, hand-written summary for the agent would be a second copy of a legal
 * claim, free to drift.
 *
 * The guide half is in `server/agent/__tests__/site-guide.test.ts`. Together they mean a claim
 * cannot be added to the page without the agent gaining it, or changed on one side alone.
 */

const ALL_CLAIMS: readonly PrivacyClaim[] = [
  ...PRIVACY_NOT_DONE,
  ...PRIVACY_CLOUDFLARE,
  ...PRIVACY_PROCESSED,
  ...PRIVACY_TOR,
  ...PRIVACY_PROCESSORS,
  ...PRIVACY_EGRESS,
  PRIVACY_OPERATOR,
];

const ALL_PROSE: readonly string[] = [
  PRIVACY_SUMMARY,
  PRIVACY_CLOUDFLARE_INTRO,
  PRIVACY_CORRECTION,
  PRIVACY_PROCESSED_INTRO,
  PRIVACY_LEGAL_BASIS,
  PRIVACY_PROCESSORS_INTRO,
  PRIVACY_PROCESSORS_OUTRO,
  PRIVACY_TOR_INTRO,
  ...PRIVACY_RIGHTS,
];

/** The page's text as a reader gets it — one line, so a claim spanning elements still matches. */
const pageText = (): string => {
  const { container } = render(<PrivacyPage />);
  return (container.textContent ?? "").replace(/\s+/g, " ");
};

const flat = (s: string) => plainPrivacyText(s).replace(/\s+/g, " ");

describe("the page renders the committed claims", () => {
  it("prints every claim's label and body verbatim", () => {
    const text = pageText();
    // The egress list is gated on the deployment's flag, so ask for the list the page itself
    // renders rather than the whole set — the agent entry is legitimately absent here.
    const rendered = ALL_CLAIMS.filter(
      (c) => PRIVACY_EGRESS.every((e) => e.id !== c.id) || privacyEgressFor(false).includes(c),
    );
    for (const claim of rendered) {
      expect(text, `${claim.id}: label missing from the page`).toContain(claim.label);
      expect(text, `${claim.id}: body missing from the page`).toContain(flat(claim.body));
    }
  });

  it("prints every committed paragraph verbatim", () => {
    const text = pageText();
    for (const prose of ALL_PROSE) {
      expect(text, `paragraph missing: ${prose.slice(0, 40)}…`).toContain(flat(prose));
    }
  });

  it("counts the egress panel's heading from the list, never from a literal", () => {
    // On mainnet the list is five without the agent and six with it; the flag is off in the
    // test environment.
    expect(privacyEgressFor(false)).toHaveLength(5);
    expect(privacyEgressFor(true)).toHaveLength(6);
    expect(pageText()).toContain("FIVE MORE PLACES DATA LEAVES YOUR BROWSER");
    // The live site has both the agent and the hub: every deployment's count has its word.
    expect(egressTitle(privacyEgressFor(true, true).length)).toBe(
      "SEVEN MORE PLACES DATA LEAVES YOUR BROWSER",
    );
  });
});

describe("the two claims that are ABSENCES", () => {
  it("states no retention period, purge interval or log lifetime", () => {
    // The retention window is plan-dependent, so a figure here would go stale silently. Every
    // claim in the file is checked, not just the rendered page, so the agent's copy is covered.
    const everything = [pageText(), ...ALL_CLAIMS.map((c) => c.body), ...ALL_PROSE].join(" ");
    expect(everything).not.toMatch(
      /\b\d+\s*(?:-|\s)?(?:hour|day|week|month)s?\b[^.]{0,40}(?:log|purge|retention|retain|delete|discard)/i,
    );
    expect(everything).not.toMatch(
      /(?:purge|retention|retained|kept)[^.]{0,30}\b\d+\s*(?:hour|day|week|month)/i,
    );
  });

  it("names no country of residence and no supervisory authority by name", () => {
    // The operator is identified by handle alone. The right to complain is stated without
    // naming a country's authority, which would name a country.
    const text = pageText();
    expect(text).toContain("@shieldedscanxyz");
    expect(text).not.toMatch(/\b(?:CNIL|ICO|Datatilsynet|Garante|Datenschutzbeauftragte)\b/);
    expect(text).toContain("the authority in your own country of residence");
  });
});

describe("what is Cloudflare's and not this project's", () => {
  /** From the claims, not the rendered page, whose list items run together without a space. */
  const sentences = (): string[] =>
    [...ALL_CLAIMS.map((c) => `${c.label} ${c.body}`), ...ALL_PROSE]
      .join(" ")
      .split(/(?<=[.?!])\s+/);

  it("names both cookies, what they are for and how long they last", () => {
    const text = pageText();
    expect(text).toMatch(/cf_clearance holds the result of the check[^.]*lasts one year/);
    expect(text).toMatch(/__cf_ob ends with your browser session/);
    expect(text).toMatch(/to tell people from bots/);
  });

  it("says a script examines the browser, and that failures are reported to Cloudflare", () => {
    const text = pageText();
    expect(text).toMatch(/examines the browser it runs in and sends the result to Cloudflare/);
    expect(text).toMatch(/That is a form of fingerprinting\./);
    expect(text).toMatch(/goes from your browser straight to Cloudflare/);
  });

  it("never denies cookies or fingerprinting without saying whose they are", () => {
    // The correction quotes the old claim in order to withdraw it.
    const denials = sentences().filter(
      (s) =>
        /\b(?:no|not|never|nothing|neither)\b/i.test(s) &&
        /cookie|fingerprint|third-party request/i.test(s) &&
        !s.startsWith("22 December 2026") &&
        !s.startsWith("earlier versions of this page"),
    );
    expect(denials.length).toBeGreaterThan(0);
    for (const sentence of denials) {
      expect(sentence).toMatch(/this project|our own|its own servers|no Cloudflare in between/i);
    }
  });

  it("claims nothing about who else is involved that Cloudflare makes false", () => {
    const everything = `${pageText()} ${sentences().join(" ")}`;
    expect(everything).not.toMatch(/tells another company you were here/);
    expect(everything).not.toMatch(/There is nothing to consent to/);
    expect(everything).not.toMatch(/None is asked to analyse anything/);
    expect(everything).not.toMatch(/collects no personal data from anyone/);
    // A lookup's address passes through Cloudflare, so "not stored" is only ever this project's.
    expect(everything).not.toMatch(
      /(?:query|ID) nor the result is stored|nothing about it is stored/,
    );
  });
});

describe("what this project does itself", () => {
  const body = (id: string) => ALL_CLAIMS.find((c) => c.id === id)?.body ?? "";

  it("claims its own pages only, and says whose the check page is", () => {
    expect(ALL_CLAIMS.find((c) => c.id === "no-third-party-content")?.label).toMatch(
      /this project’s own pages/,
    );
    expect(body("no-third-party-content")).toContain("challenges.cloudflare.com");
  });

  it("says what the search box sends, as the search box decides it", () => {
    // Any single word is a possible name, and is looked up.
    expect(classifySearchQuery("privacy").type).toBe("name");
    expect(classifySearchQuery("two words").type).toBe("invalid");
    expect(body("search")).toMatch(/Any single word[^.]*is sent too/);
    expect(pageText()).not.toMatch(/ordinary typing sends nothing/);
  });

  it("names every page that asks for more while it is open", () => {
    for (const page of [
      "home",
      "block",
      "transaction",
      "cross-chain",
      "stats",
      "pulse",
      "shielded",
    ]) {
      expect(body("live-updates")).toContain(page);
    }
    expect(body("live-updates")).toMatch(/network page asks once/);
    expect(PRIVACY_EGRESS_INTRO).not.toMatch(/\bonly\b/);
  });

  it("says that requests are counted per address and that some are refused", () => {
    expect(body("counters-in-memory")).toMatch(/requests from each IP address, a minute at a time/);
    expect(body("no-profile")).toMatch(
      /how many came from an IP address, or a Tor circuit, in that time/,
    );
    const rights = PRIVACY_RIGHTS.join(" ");
    expect(rights).toMatch(/turns away crawlers[^.]*any IP address that sends too many/);
    expect(rights).not.toMatch(/makes no automated decision/);
  });
});

describe("the marker renderer", () => {
  it("draws a code span, an emphasis, an internal link and an external link", () => {
    const { container } = render(
      <PrivacyText text="a `code` and *ink* and [/ai-agent](/ai-agent) and [handle](https://x.com/a)" />,
    );
    expect(container.querySelector(".font-mono")?.textContent).toBe("code");
    expect(container.querySelector(".text-ink")?.textContent).toBe("ink");
    const links = [...container.querySelectorAll("a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/ai-agent", "https://x.com/a"]);
    // An off-site link must not hand the target a referrer, the standard every other outbound
    // link on this site meets.
    expect(links[1]!.getAttribute("rel")).toBe("noopener noreferrer");
    expect(container.textContent).toBe("a code and ink and /ai-agent and handle");
  });

  it("never emits markup from the text — an unmatched marker stays a literal character", () => {
    const { container } = render(<PrivacyText text="<b>bold</b> and a lone ` tick" />);
    expect(container.querySelector("b")).toBeNull();
    expect(container.textContent).toBe("<b>bold</b> and a lone ` tick");
  });

  it("strips markers for the agent, keeping the link text and dropping its target", () => {
    // The target is dropped on purpose: a URL in a payload is a URL a model may quote, and
    // `guard.ts` allowlists what an answer may link.
    expect(plainPrivacyText("see [/ai-agent](/ai-agent) or [us](https://x.com/a)")).toBe(
      "see /ai-agent or us",
    );
    expect(plainPrivacyText("a `Set-Cookie` header and *emphasis*")).toBe(
      "a Set-Cookie header and emphasis",
    );
  });
});

describe("the zero-indexer hub lookup", () => {
  const hubOff = privacyEgressFor(true, false);
  const hubOn = privacyEgressFor(true, true);

  it("is absent, with every other entry exactly as before, when no hub is asked", () => {
    expect(hubOff.map((c) => c.id)).not.toContain("hub-check");
    expect(hubOff.find((c) => c.id === "agent")?.body).toMatch(
      /^This is the only feature on the site that hands what you write to another company to work on, and/,
    );
    expect(hubOff.find((c) => c.id === "playground")?.body).toMatch(
      /Nothing is proxied through a third party and no result is stored\.$/,
    );
    // The page's default reads the build flag, which is off here.
    expect(privacyEgressFor(true)).toEqual(hubOff);
  });

  it("is listed where a hub is asked, and the claims it would falsify say so", () => {
    const hub = hubOn.find((c) => c.id === "hub-check");
    expect(hub).toBeDefined();
    // Every trigger, the one datum sent, from where, and each answer's lifetime.
    for (const phrase of [
      "transaction page",
      "public API",
      "MCP server",
      "API playground",
      "AI agent",
      "never your browser",
      "Only the transaction ID is sent",
      "5 to 60 seconds",
      "every 15 seconds",
    ]) {
      expect(hub?.body).toContain(phrase);
    }
    expect(hubOn.find((c) => c.id === "agent")?.body).toMatch(
      /may also reach the zero-indexer hub, above/,
    );
    expect(hubOn.find((c) => c.id === "playground")?.body).toMatch(/transaction lookup above/);
    expect(hubOn).toHaveLength(hubOff.length + 1);
  });

  it("says the enclave check runs from the server, on a timer, and sends nothing about a reader", () => {
    // Said within the hub's entry: it leaves no reader's browser, so it is not one of the places
    // the heading counts.
    const hub = hubOn.find((c) => c.id === "hub-check");
    for (const phrase of [
      "the server checks that hub’s enclave every 10 minutes",
      "nothing about any visitor",
    ]) {
      expect(hub?.body).toContain(phrase);
    }
  });
});
