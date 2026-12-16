import { describe, expect, it } from "vitest";
import { LINK_PREVIEW_AGENTS, isLinkPreviewAgent, linkPreviewDocument } from "../link-preview";

const TXID = "a3f29c4e".padEnd(64, "0");
const ADDRESS = "t1XWk29dAliceFixtureAddr000001";

/** What a service reads from the document: every tag, by its name. */
function tags(path: string): Record<string, string> {
  const page = new DOMParser().parseFromString(linkPreviewDocument(path), "text/html");
  const found: Record<string, string> = {
    title: page.title,
    canonical: page.querySelector('link[rel="canonical"]')!.getAttribute("href")!,
    body: page.body.textContent!.trim(),
  };
  for (const meta of page.querySelectorAll("meta[content]")) {
    found[(meta.getAttribute("property") ?? meta.getAttribute("name"))!] =
      meta.getAttribute("content")!;
  }
  return found;
}

const ORIGIN = "http://localhost:3000";

describe("the card for a page", () => {
  it.each([
    [`/tx/${TXID}`, "Transaction a3f29c4e…00000000", `/tx/${TXID}/opengraph-image`],
    ["/block/3428150", "Block 3428150", "/og.png"],
    [`/block/${TXID}`, `Block ${TXID}`, "/og.png"],
    [`/address/${ADDRESS}`, "Address t1XWk29d…dr000001", "/og.png"],
    ["/cross-chain/thor-8842", "Transfer thor-8842", "/og.png"],
  ])("%s has a title, a canonical address and an image", (path, title, image) => {
    const card = tags(path);
    expect(card.title).toBe(`${title} · shieldedscan`);
    for (const name of ["og:title", "twitter:title"]) expect(card[name]).toBe(title);
    for (const name of ["canonical", "og:url"]) expect(card[name]).toBe(ORIGIN + path);
    for (const name of ["og:image", "twitter:image"]) expect(card[name]).toBe(ORIGIN + image);
    expect(card["twitter:card"]).toBe("summary_large_image");
    expect(card["og:description"]).toMatch(/Zcash/);
    expect(card["og:site_name"]).toBe("shieldedscan");
  });

  it("writes identifiers the site's own way", () => {
    expect(tags(`/tx/${TXID.toUpperCase()}`).canonical).toBe(`${ORIGIN}/tx/${TXID}`);
    expect(tags("/block/007").canonical).toBe(`${ORIGIN}/block/7`);
  });

  it("states nothing it would have had to read", () => {
    for (const path of [`/tx/${TXID}`, "/block/3428150", `/address/${ADDRESS}`]) {
      const card = tags(path);
      expect(card.description).not.toMatch(/\d/);
      expect(card.body).toBe("Open this link in a browser to see the page.");
    }
  });

  it.each([
    "/tx/%3Cscript%3Ealert(1)%3C%2Fscript%3E",
    '/tx/"onload="x',
    "/tx/3428150",
    "/tx/%E0%A4%A",
    "/block/%207%20",
    "/block/-5",
    "/address/hello",
    `/address/${TXID}`,
    "/cross-chain/%22%3E%3Cimg%3E",
    "/cross-chain/..%2F..%2Fx",
    "//evil.example/x",
    "/tx/a/b",
  ])("repeats nothing of %s, and gives the site's card", (path) => {
    const card = tags(path);
    expect(card["og:title"]).toBe("shieldedscan — Zcash Block Explorer");
    expect(card.canonical).toBe(`${ORIGIN}/`);
    expect(linkPreviewDocument(path)).not.toMatch(/<script|<img|onload|evil/);
  });

  it("gives a later page of a list the site's card and the list's address", () => {
    expect(tags("/blocks").canonical).toBe(`${ORIGIN}/blocks`);
    expect(tags("/network/nodes").canonical).toBe(`${ORIGIN}/network/nodes`);
  });
});

describe("who is a link-preview service", () => {
  it.each([...LINK_PREVIEW_AGENTS])("knows %s inside a longer name", (name) => {
    expect(isLinkPreviewAgent(`Mozilla/5.0 (compatible; ${name.toUpperCase()}/1.0)`)).toBe(true);
  });

  it("is not a search engine, a browser or the nameless", () => {
    for (const ua of ["Googlebot/2.1", "bingbot/2.0", "Mozilla/5.0 (X11; Linux) Chrome/140", null])
      expect(isLinkPreviewAgent(ua)).toBe(false);
  });
});
