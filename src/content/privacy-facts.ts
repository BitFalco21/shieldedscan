import { isTestnet } from "@/lib/network";
import { X_PROJECT_HANDLE, X_PROJECT_URL } from "@/lib/links";
import { ONION_HOST, ONION_SITE_URL } from "@/lib/onion";
import { apiBaseUrl, isOnion, PUBLIC_API_URL } from "@/lib/site";
import { AGENT_HOST_NAME, agentModelNames } from "@/lib/agent";
import { isHubLookupEnabled } from "@/lib/zero-indexer-hub";

/**
 * What `/privacy` claims, as data — the page renders it, and the agent reads it.
 *
 * There is exactly one copy of these claims: `PrivacyPage` renders these strings, the agent's
 * `site_guide` 'privacy' section renders the same strings, and `privacy-facts.test.tsx` fails
 * when either stops containing one. A hand-written summary beside the page would be a second
 * copy of a legal claim, free to drift.
 *
 * Every claim the page makes about collection, processing, processors, egress, the legal basis
 * and rights lives here, and a new claim belongs here too. What stays in the page as ordinary
 * JSX is elaboration that asserts nothing about data we hold (the chain-data and changes
 * panels).
 *
 * One text serves both addresses, `shieldedscan.xyz` and the onion one, so whatever is true at only
 * one of them names it.
 *
 * Markup: the bodies are plain text with three markers, so one string serves a rendered page
 * and a text payload: `` `x` `` is a code span, `*x*` an emphasis, `[text](url)` a link.
 * `renderPrivacyText` draws them; `plainPrivacyText` strips them for the agent, keeping the
 * link text and dropping the URL, since `guard.ts` allowlists what an answer may link.
 */
export interface PrivacyClaim {
  /** Stable id — the test names a drifted claim by it, and the guide does not print it. */
  readonly id: string;
  /** The lead the page prints in ink. Short, and a claim in its own right. */
  readonly label: string;
  /** The rest of it. Markers as described above; never HTML. */
  readonly body: string;
}

/** The page's opening summary — the whole policy in a few sentences. */
export const PRIVACY_SUMMARY =
  "This project sets no cookies, runs no analytics and no tracking script, has no accounts and asks for no personal information. The one thing it writes in your browser is the colour theme, and only if you pick one from the menu at the top. Cloudflare, the company in front of shieldedscan.xyz, does more than that: to tell people from bots it sets cookies and runs a check in your browser. The site’s onion address, inside the Tor network, goes around it. What follows is the full account: what this project does itself, what the companies that carry a request do, and what rights you have over it.";

/**
 * Who is responsible. Identification is by handle only: no personal name and no country of
 * residence appears here, which is also why the rights claim names no supervisory authority.
 * A test pins both absences.
 */
export const PRIVACY_OPERATOR: PrivacyClaim = {
  id: "operator",
  label: "Contact",
  body: `for any privacy question or request: [${X_PROJECT_HANDLE}](${X_PROJECT_URL}) on X. There is deliberately no contact form on this site, because a form is a way of collecting data and this site does not need one.`,
};

/** What this project does not do itself. What Cloudflare does is `PRIVACY_CLOUDFLARE`. */
export const PRIVACY_NOT_DONE: readonly PrivacyClaim[] = [
  {
    id: "no-cookies",
    label: "No cookies of our own.",
    body: "Not for analytics, not for preferences, not “essential” ones: nothing this project’s own code sends carries a `Set-Cookie` header. The cookies you may find under shieldedscan.xyz are Cloudflare’s, described below.",
  },
  {
    id: "no-analytics",
    label: "No analytics and no tracking script.",
    body: "No Google Analytics, no Plausible, no Fathom, no pixel, no beacon, no session recorder. This project does no fingerprinting. The script Cloudflare runs at shieldedscan.xyz, described below, does examine your browser.",
  },
  {
    id: "one-storage-key",
    label: "One key in localStorage, and only if you ask.",
    body: "Choosing a colour theme from the menu at the top stores its name under the key `theme` — nothing else, and nothing at all until you choose one. It is never sent to any server; switching back to the default removes it, as does clearing site data. This project writes nothing to sessionStorage or IndexedDB, and the search palette keeps no history.",
  },
  {
    id: "no-accounts",
    label: "No accounts, no sign-in, no email collection.",
    body: "There is no newsletter and no waiting list. There are no API keys either — the public API is keyless, because a key would be an identifier and this project stores none.",
  },
  {
    id: "no-third-party-content",
    label: "Nothing on this project’s own pages is loaded from another company’s address.",
    body: "Fonts, icons, logos and charts are served from this domain, and a Content Security Policy tells your browser to refuse anything from elsewhere except this project’s own public API. The page Cloudflare may show you first at shieldedscan.xyz, to check that you are a person, is Cloudflare’s own and loads from `challenges.cloudflare.com`.",
  },
  {
    id: "no-advertising",
    label: "No advertising, and this project neither sells data nor hands it on",
    body: "for anyone else’s purposes.",
  },
];

/** The framing above what Cloudflare does: whose it is, and why it is there. */
export const PRIVACY_CLOUDFLARE_INTRO =
  "At shieldedscan.xyz, Cloudflare stands between your browser and the website to tell people from bots. At the onion address none of this applies. Automated traffic can use up the server that people are reading from, and this project’s own limits do not stop all of it. What follows is done by Cloudflare, not by this project’s code. It is what this project can see from the outside: Cloudflare decides the details and can change them.";

/**
 * What Cloudflare does in a reader's browser. Observed on the live site, so each claim is something a
 * reader can check in their own browser's tools; what Cloudflare does with it afterwards is not.
 */
export const PRIVACY_CLOUDFLARE: readonly PrivacyClaim[] = [
  {
    id: "cloudflare-cookies",
    label: "It sets cookies.",
    body: "There were two when this page was last updated. `cf_clearance` holds the result of the check, so that you are not checked again on every page, and lasts one year. `__cf_ob` ends with your browser session. While they last, Cloudflare can tell that a request comes from a browser it has already seen. This project’s code neither sets them nor reads them.",
  },
  {
    id: "cloudflare-check",
    label: "It runs a script in your browser.",
    body: "The script comes from an address under `/cdn-cgi/` on that domain, examines the browser it runs in and sends the result to Cloudflare. That is a form of fingerprinting. This project does not receive what it collects and cannot tell you everything it looks at. On some pages, transaction, block and address pages among them, you may have to wait for the check or confirm that you are a person before the page opens.",
  },
  {
    id: "cloudflare-reports",
    label: "It asks your browser to report failed connections.",
    body: "Responses from shieldedscan.xyz carry headers (`Report-To` and `NEL`) that ask browsers supporting them to tell Cloudflare when a connection to this site fails. Such a report goes from your browser straight to Cloudflare and names the address that did not load.",
  },
  {
    id: "cloudflare-refusing",
    label: "You can refuse it, at a cost.",
    body: "Deleting this site’s cookies removes Cloudflare’s too. If you block them, or switch JavaScript off, Cloudflare may check you more often or not let you through to some pages.",
  },
  {
    id: "cloudflare-not-api",
    label: "The data API has none of this.",
    body: `Requests to \`${isOnion ? PUBLIC_API_URL : apiBaseUrl}\` go straight to this project’s own server: no Cloudflare in between, no cookie set, no check. ${isTestnet ? "What you try on this site’s API reference page goes there." : "At shieldedscan.xyz, what you ask Zeno and what you try on the API reference page go there."} Cloudflare’s cookies belong to the whole shieldedscan.xyz domain, so a browser that opens an API address on it directly may send them along; the API ignores them.`,
  },
  {
    id: "cloudflare-policy",
    label: "What Cloudflare does with all this",
    body: "is set out in [its own privacy policy](https://www.cloudflare.com/privacypolicy/), and this project cannot check it for you.",
  },
];

/** The framing sentence above the processing list — an IP is personal data and cannot be avoided. */
export const PRIVACY_PROCESSED_INTRO =
  "To send you a page, a server has to receive a request from your *IP address*, along with whatever your browser sends with it — the page you asked for, your user agent, and possibly a referring URL. Under the GDPR an IP address is personal data. On the open web it is not possible to serve a website without processing one, and any site claiming otherwise is describing a wish. Over Tor it is possible, as described below.";

/**
 * What is processed anyway. The first claim is scoped to "this project's own servers": Cloudflare
 * carries every website request and Netlify those of its standby copy, and both keep records of
 * their own that we cannot switch off. Dropping the scope would state the opposite.
 */
export const PRIVACY_PROCESSED: readonly PrivacyClaim[] = [
  {
    id: "no-access-logs",
    label: "This project’s own servers keep no access logs.",
    body: "The reverse proxy in front of the website and the data API has request logging switched off outright — not truncated, not anonymised, discarded — and the applications behind it log their own start-up, shutdown and errors, never who asked. There is deliberately no automatic IP-banning tool, because banning by address means writing addresses to disk. Two providers that can carry a request to shieldedscan.xyz, Cloudflare and Netlify, keep records of their own — described below.",
  },
  {
    id: "counters-in-memory",
    label: "Rate-limit counters are held in memory only.",
    body: "They count the requests from each IP address, a minute at a time (an hour for questions to Zeno), so that one visitor cannot overwhelm a single server. Over Tor they count each Tor circuit, a temporary connection that names nobody. For the data API’s live stream, which this site does not use, they also hold which connections an address, or an IPv6 network, has open, until the last one closes, and the public Zcash addresses that a program asks to be told about, until its connection closes. They are never written to disk, and they are gone when the process restarts.",
  },
  {
    id: "p2p-node-addresses",
    label: "The network crawler stores the addresses of Zcash nodes, never of visitors.",
    body: "To draw the node map, a crawler on this project’s own server performs the Zcash peer-to-peer handshake with every node address the network advertises to it — as every Zcash node does — and keeps those addresses with the country, city and network operator a GeoIP database assigns to them. They are the addresses of Zcash *nodes*, published by the network itself to anyone who asks, and have nothing to do with anyone reading this site. No page, API response or rendered element ever carries one: what leaves the server is a country, a network operator, a one-degree grid cell, a one-way hash. The GeoIP lookup runs on this project’s own server against a downloaded database, so no address is sent anywhere to be looked up.",
  },
  {
    id: "wallet-server-checks",
    label: "The wallet server checks ask for blocks, and say nothing of you.",
    body: "Once an hour, whoever visits, this project’s own server asks public Zcash wallet servers for the same public blocks a wallet asks for, and keeps what was wrong with the answers. Those requests carry nothing about anyone reading this site.",
  },
  {
    id: "no-profile",
    label: "This project builds no profile.",
    body: "Two things on its own servers link one request to another. One is the count above: how many came from an IP address, or a Tor circuit, in that time, never which pages. The other is the data API’s live stream, one connection that stays open for up to about an hour: a program that comes back says where in the stream it stopped, a number that is the same for everyone. A program can also ask there to be told about public Zcash addresses it names: that list is kept in memory for that connection alone, and is never logged. This project gives you no identifier: no cookie, no fingerprint, no account. Cloudflare can recognise a browser through its cookies, as described above.",
  },
];

/** The legal basis, named with its article. */
export const PRIVACY_LEGAL_BASIS =
  "The legal basis for this processing is *legitimate interests* (GDPR Article 6(1)(f)): delivering the pages you asked for and keeping the service available, which includes telling people from bots. Your interests were weighed against it, which is precisely why this project’s own logging is off.";

/** The framing above the Tor claims, with the address itself. */
export const PRIVACY_TOR_INTRO = `The website can also be reached inside the Tor network, for instance with Tor Browser, at [${ONION_HOST}](${ONION_SITE_URL}). The data API is there too, at \`api.${ONION_HOST}\`.`;

/** What is different at the onion address, and what is not: Tor hides who asks, never what for. */
export const PRIVACY_TOR: readonly PrivacyClaim[] = [
  {
    id: "tor-no-address",
    label: "Your IP address does not reach this project.",
    body: "Tor hides it on the way, so there is none here to process, count or pass on.",
  },
  {
    id: "tor-no-cloudflare",
    label: "Cloudflare and Netlify are not involved.",
    body: "So neither sets a cookie nor checks your browser, and this project sets no cookie there either. Volunteers’ computers relay the request, encrypted from your browser to this server, so they cannot read it.",
  },
  {
    id: "tor-still-seen",
    label: "What you ask for still reaches this server.",
    body: "Tor hides who is asking, not the page, address or transaction asked for. This project does not record it, over Tor or otherwise.",
  },
  {
    id: "tor-left-out",
    label: "Zeno and the test network are not offered there.",
    body: "Both are at shieldedscan.xyz.",
  },
];

/** The framing above the processor list. */
export const PRIVACY_PROCESSORS_INTRO =
  "Three infrastructure providers act as processors: all three for shieldedscan.xyz, only netcup for the onion address. Each necessarily handles the connections it carries and keeps its own operational records under its own policy. Cloudflare is also asked to judge whether a visitor is a bot; the other two are not asked to analyse anything about you. This project exports nothing about individual visitors from those records and joins nothing to them.";

/**
 * The providers that carry the request. No retention figure appears here, and none may be
 * added: Netlify's window is plan-dependent, so a number would silently become false.
 */
export const PRIVACY_PROCESSORS: readonly PrivacyClaim[] = [
  {
    id: "cloudflare",
    label: "Cloudflare",
    body: "sits in front of the website only — never the data API — to filter automated traffic, since 2026-09-07. Every request to shieldedscan.xyz passes through it, with the IP address it came from and the page asked for; what it does in your browser is described above. It is a US company, so carrying a request from a visitor in Europe can involve a transfer outside the EEA, made under the safeguards in Cloudflare’s own data processing terms. It keeps its own records of the requests it carries. This project looks at them in Cloudflare’s dashboard when working out how to stop automated traffic.",
  },
  {
    id: "netlify",
    label: "Netlify",
    body: "holds a standby copy of shieldedscan.xyz, used when this project’s own server cannot serve it. Netlify is a US company, so while the standby is in use, serving a page to a visitor in Europe involves a transfer outside the EEA, made under the safeguards in Netlify’s own data processing terms. Netlify records each request it serves, including the IP address it came from, and makes a short recent window of them visible to this project in its dashboard — collection that no customer can switch off.",
  },
  {
    id: "netcup",
    label: "netcup",
    body: "provides the server in Vienna, Austria that runs the website, the Zcash node, the database and the data API. That machine is inside the EU.",
  },
];

/** What is NOT involved — the claim that makes the list of three exhaustive. */
export const PRIVACY_PROCESSORS_OUTRO =
  "Nothing else is involved in serving a page. This project uses no analytics service and no error-reporting service, and nothing sits in front of the data API at all.";

/** The framing above the egress list, and the reason the list exists at all. */
export const PRIVACY_EGRESS_INTRO =
  "Cloudflare’s check, described above, runs on its own. The features below also send something beyond an ordinary page request. They are listed because a privacy page that omits them would be technically accurate and practically misleading.";

/**
 * The places data genuinely leaves the browser.
 *
 * `agentOnly` gates the AI-agent entry on the deployment's own flag, so the page's heading
 * count and the agent's own account of itself both derive from one list.
 */
export interface PrivacyEgressClaim extends PrivacyClaim {
  /** Present only where the agent is switched on for this deployment. */
  readonly agentOnly?: true;
  /** Present only on mainnet, where the page it describes exists. */
  readonly mainnetOnly?: true;
  /** Present only where this site asks a zero-indexer hub (`isHubLookupEnabled`). */
  readonly hubOnly?: true;
  /**
   * The body where a hub is asked, when that lookup changes what this entry may claim. Only the
   * hub's own entry and the two that would otherwise overclaim carry one; with the hub off the page
   * reads exactly as it did before the lookup existed.
   */
  readonly hubBody?: string;
}

/** The agent's entry, from its opening sentence on. */
const agentBody = (lead: string): string =>
  `${lead} If you use [/ai-agent](/ai-agent), ask Zeno on the learning page, or ask him from the Zeno button in the corner of other pages, the text of your question — and any earlier turns in that conversation — is sent from your browser to this project’s API, and from there to *${AGENT_HOST_NAME}*, which runs ${agentModelNames((name) => `*${name}*`)} inside a hardware trusted execution environment — an enclave the host itself is not supposed to be able to read into. Before it sends anything, this project’s server checks the signed proof of what the enclave it is talking to runs; if the check fails, your question is not sent. That is a stronger arrangement than a promise not to retain your question, and it is why this site uses it. It is still *someone else’s computer*: ${AGENT_HOST_NAME} is a *separate controller*, the guarantee is theirs to keep, and this project can verify the attestation but not audit their operations on your behalf. By its own account ${AGENT_HOST_NAME} records each request’s model, size and time, and not its text; the request comes from this project’s server, not from you. This project stores no part of the conversation: not the question, not the answer, not an identifier, and nothing survives closing the tab. It does keep one number — a daily total of how many questions were asked and what they cost — because that is what stops the agent spending past its budget. It records no request individually and nothing that could distinguish one asker from another, which is the same reason the rate-limit counters described above are allowed to exist. *Do not paste a viewing key, a seed phrase, or anything you would not publish.* If you would rather nothing left the site, do not ask Zeno — everything else here works without him, and the button sends nothing until you do.`;

const playgroundBody = (tail: string): string =>
  `On the API reference page, the “try it” control sends a request from your browser directly to \`${apiBaseUrl}\`. That is this project’s own keyless public API on the server described above, subject to the same no-logging rule. ${tail}`;

export const PRIVACY_EGRESS: readonly PrivacyEgressClaim[] = [
  {
    id: "search",
    label: "The search box.",
    body: "When what you type could be a transaction ID, an address, a block height or a Zcash name, your browser asks this site’s own server whether it exists, so the dropdown can offer a real result rather than a guess. Any single word of letters and digits could be a Zcash name, so a word is sent too, once you pause; several words with spaces between them are not. That request goes to this site, through Cloudflare like every page at shieldedscan.xyz, and nowhere else, and this project stores neither the query nor the result.",
  },
  {
    id: "learn-check",
    mainnetOnly: true,
    label: "The learning page’s transaction check.",
    body: "On [/learn](/learn), checking a transaction ID asks this site’s own server what that transaction is, so the page can show what the blockchain shows about it. That request goes to this site, through Cloudflare like every page at shieldedscan.xyz, and nowhere else, and this project stores neither the ID nor the result. It is optional: every step works without it, the practice simulator sends nothing at all, and the address check on the same page runs entirely in your browser.",
  },
  {
    id: "hub-check",
    mainnetOnly: true,
    hubOnly: true,
    label: "A transaction this site cannot find.",
    body: "Light wallets can send a transaction through Shielded Labs’ zero-indexer, whose hub holds it for up to about 25 minutes before publishing it in a batch. When a transaction this site has no record of is looked up — on a transaction page, through the public API or its MCP server (the API playground included) or by the AI agent where it is offered — this project’s server, never your browser, asks that hub whether it holds it. Only the transaction ID is sent: never your IP address or anything else about you. Each answer is kept for 5 to 60 seconds, depending on what it was, so repeat lookups do not repeat the question, and this project stores nothing about the lookup. While the hub holds the transaction, its page asks this site again every 15 seconds. Apart from any lookup, the server checks that hub’s enclave every 10 minutes, for [/network/attestations](/network/attestations), sending a random number and nothing about any visitor. Shielded Labs is a separate party with its own policy.",
  },
  {
    id: "playground",
    label: "The API playground.",
    body: playgroundBody("Nothing is proxied through a third party and no result is stored."),
    hubBody: playgroundBody(
      "Nothing is proxied through a third party and no result is stored; the one thing a request can make the server ask elsewhere is the transaction lookup above.",
    ),
  },
  {
    id: "agent",
    agentOnly: true,
    label: "The AI agent.",
    body: agentBody(
      "This is the only feature on the site that hands what you write to another company to work on, and it is the most consequential entry on this page.",
    ),
    hubBody: agentBody(
      "This is the only feature on the site that hands what you write to another company to work on (a transaction ID you ask about may also reach the zero-indexer hub, above), and it is the most consequential entry on this page.",
    ),
  },
  {
    id: "live-updates",
    label: "Live updates.",
    body: "Some pages ask this site’s own server for newer data while the tab is visible, so a new block appears without a reload: the home page, the block, transaction and cross-chain lists, and the stats, pulse and shielded pages. The network page asks once, for the picture it draws. Those requests go to this site, through Cloudflare like every page at shieldedscan.xyz, and nowhere else. This project puts no identifier in them — only which filter or period the page is showing — and stores nothing about them. With JavaScript switched off, these pages show the chain as it stood when they loaded.",
  },
  {
    id: "external-links",
    label: "Links to other sites.",
    body: "Cross-chain transfers link out to the venue that recorded the far side of a swap. Following any external link is a visit to that site, governed by their policy, not this one. This site sends a restrictive referrer by default, and venue links are marked to send *no referrer at all*, so the venue is not told which page sent you.",
  },
];

/**
 * The egress list for a deployment: the agent's entry appears only where the agent does, and the
 * hub lookup (with the wording it changes) only where a hub is asked.
 */
export const privacyEgressFor = (
  agentEnabled: boolean,
  hubEnabled: boolean = isHubLookupEnabled,
): readonly PrivacyEgressClaim[] =>
  PRIVACY_EGRESS.filter(
    (claim) =>
      (agentEnabled || claim.agentOnly !== true) &&
      (!isTestnet || claim.mainnetOnly !== true) &&
      (hubEnabled || claim.hubOnly !== true),
  ).map((claim) => (hubEnabled && claim.hubBody ? { ...claim, body: claim.hubBody } : claim));

/**
 * Your rights. This project stores no identifier, so the controller cannot identify a requester and is
 * not required to collect more data in order to (Article 11); the page says so rather than
 * promising a lookup it cannot perform. No supervisory authority is named, because naming one
 * would name a country.
 */
export const PRIVACY_RIGHTS: readonly string[] = [
  "Under the GDPR you have the right to access your personal data, to have it corrected or erased, to restrict or object to its processing, and to receive it in a portable form. You also have the right to lodge a complaint with a supervisory authority, and you may complain to the authority in your own country of residence.",
  "An honest caveat about exercising them here: because this project stores no identifier, it *cannot identify you* from a request and holds nothing to look up, correct, export or delete. GDPR Article 11 covers exactly this situation — a controller is not required to collect additional information purely to identify someone. In practice the answer to an access request will be that this project holds no data about you. That answer does not cover the records Cloudflare and Netlify keep, described above: those companies hold them, under their own policies.",
  "This project does no profiling. Some refusals are automatic. The site turns away crawlers whose name is on its list, and for a short time any IP address that sends too many requests, or any Tor circuit that does. When requests are too many in total, over Tor or at the data API, some are refused whoever sent them. Cloudflare can ask a browser to prove it is not a bot, or refuse it. This site is not directed at children and does not knowingly process any child’s data.",
];

/** The correction the page owes: what earlier versions denied. */
export const PRIVACY_CORRECTION =
  "22 December 2026: earlier versions of this page said that the site sets no cookies, does no fingerprinting and makes no third-party requests. That is true of this project’s own code and not of Cloudflare, which has been in front of the website since 7 September 2026. They also said that ordinary typing in the search box sends nothing, which is not true of a single word, and that no decision here is automated. The page now says what happens.";

const MARKER = /`([^`]+)`|\*([^*]+)\*|\[([^\]]+)\]\(([^)]+)\)/g;

/**
 * One claim as plain prose: markers removed, link text kept, link TARGET dropped.
 *
 * The target is dropped rather than appended because this text goes to the agent, and a URL in
 * a payload is a URL a model may quote — `guard.ts` allowlists what an answer may link, and the
 * page guide already refuses to carry absolute URLs for the same reason.
 */
export const plainPrivacyText = (text: string): string =>
  text.replace(MARKER, (_m, code, emph, linkText) => code ?? emph ?? linkText);
