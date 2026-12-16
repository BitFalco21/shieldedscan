import { classifySearchQuery } from "@/domain/search";
import { entityTitle, type EntityRoute } from "./entity-title";
import { siteDescription, siteShareName, siteTitle, siteTwitterCard } from "./share-card";
import { siteUrl } from "./site";
import { isTestnet } from "./network";

/**
 * What a link-preview service is given for a page the browser check guards: the tags it draws a
 * card from and nothing else. It cannot run the check, and its name is all it offers, so it gets
 * an answer that is worth nothing to anyone borrowing the name.
 *
 * Nothing is read to write it, so it states nothing about the thing itself: not a figure, nor
 * whether it exists. Only an identifier this site could route is repeated.
 */

/** Services that fetch one page to draw the card for a link someone posted. */
export const LINK_PREVIEW_AGENTS: readonly string[] = [
  "Twitterbot",
  "facebookexternalhit",
  "Slackbot",
  "Discordbot",
  "TelegramBot",
  "LinkedInBot",
  "WhatsApp",
  "redditbot",
  "Mastodon",
  "Bluesky",
];

export function isLinkPreviewAgent(userAgent: string | null): boolean {
  const ua = (userAgent ?? "").toLowerCase();
  return LINK_PREVIEW_AGENTS.some((name) => ua.includes(name.toLowerCase()));
}

const DESCRIPTIONS: Record<EntityRoute, string> = {
  tx: "What the Zcash blockchain shows about this transaction, and what it keeps private.",
  block: "This Zcash block and the transactions in it.",
  address: "What the Zcash blockchain shows about this address, and what it keeps private.",
  "cross-chain": "A swap between Zcash and another blockchain, with both sides.",
};

/** A page that is not about one thing: plain words, none of the entity routes. */
const LIST_PAGE = /^(?!\/(?:tx|block|address)\/)(?:\/[a-z-]+){1,2}$/;

const TRANSFER_ID = /^[a-z0-9][\w.:-]{0,199}$/i;

/** The identifier as this site writes it, or null when the route could not serve it. */
function identifier(route: EntityRoute, encoded: string): string | null {
  let value: string;
  try {
    value = decodeURIComponent(encoded);
  } catch {
    return null;
  }
  if (route === "cross-chain") return TRANSFER_ID.test(value) ? value : null;
  if (value !== value.trim()) return null;
  const query = classifySearchQuery(value);
  if (query.type === "hash64") return route === "address" ? null : query.hash;
  if (query.type === "height") return route === "block" ? String(query.height) : null;
  if (query.type === "transparent-address" || query.type === "shielded-address") {
    return route === "address" ? query.address : null;
  }
  return null;
}

interface Card {
  title: string;
  description: string;
  path: string;
  image: string;
  imageAlt: string;
  width: number;
  height: number;
}

const SITE_IMAGE = isTestnet
  ? { image: "/icon-512.png", imageAlt: "shieldedscan testnet", width: 512, height: 512 }
  : { image: "/og.png", imageAlt: "./shieldedscan", width: 1200, height: 630 };

function cardFor(pathname: string): Card {
  const match = /^\/(tx|block|address|cross-chain)\/([^/]+)$/.exec(pathname);
  const route = match?.[1] as EntityRoute | undefined;
  const id = route && identifier(route, match![2]!);
  if (!route || !id) {
    // A later page of a list, or an address nothing answers to: the site's own card.
    const path = LIST_PAGE.test(pathname) ? pathname : "/";
    return { title: siteTitle, description: siteDescription, path, ...SITE_IMAGE };
  }
  const path = `/${route}/${encodeURIComponent(id)}`;
  return {
    title: entityTitle[route](id),
    description: isTestnet ? `Zcash TESTNET. ${DESCRIPTIONS[route]}` : DESCRIPTIONS[route],
    path,
    ...(route === "tx"
      ? {
          image: `${path}/opengraph-image`,
          imageAlt: "shieldedscan transaction summary",
          width: 1200,
          height: 630,
        }
      : SITE_IMAGE),
  };
}

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const escape = (text: string): string => text.replace(/[&<>"']/g, (c) => ENTITIES[c]!);

/** The document for a path. Its one sentence is for a person who arrives under such a name. */
export function linkPreviewDocument(pathname: string): string {
  const card = cardFor(pathname);
  const url = new URL(card.path, siteUrl).toString();
  const image = new URL(card.image, siteUrl).toString();
  const og = (property: string, content: string | number) =>
    `<meta property="og:${property}" content="${escape(String(content))}">`;
  const named = (name: string, content: string) =>
    `<meta name="${name}" content="${escape(content)}">`;
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    `<title>${escape(card.title)} · ${siteShareName}</title>`,
    named("description", card.description),
    `<link rel="canonical" href="${escape(url)}">`,
    og("type", "website"),
    og("site_name", siteShareName),
    og("title", card.title),
    og("description", card.description),
    og("url", url),
    og("image", image),
    og("image:width", card.width),
    og("image:height", card.height),
    og("image:alt", card.imageAlt),
    // The big card only where the image is one: testnet's site image is the square avatar.
    named("twitter:card", card.width > card.height ? "summary_large_image" : siteTwitterCard),
    named("twitter:title", card.title),
    named("twitter:description", card.description),
    named("twitter:image", image),
    named("twitter:image:alt", card.imageAlt),
    "</head><body><p>Open this link in a browser to see the page.</p></body></html>",
  ].join("\n");
}
