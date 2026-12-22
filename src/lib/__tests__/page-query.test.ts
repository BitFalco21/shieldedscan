import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EDGE_CACHE_POLICIES, STATIC_PAGES } from "../edge-cache";
import { unreadParams } from "../page-query";

const unread = (url: string) => {
  const { pathname, searchParams } = new URL(url, "https://site.example");
  return unreadParams(pathname, searchParams);
};

describe("the parameters a shared page does not read", () => {
  it("names what nothing reads", () => {
    expect(unread("/?x=1")).toEqual(["x"]);
    expect(unread("/txs?kind=shielded&page=2&page=3")).toEqual(["page"]);
    expect(unread("/miners/foundry?window=30d&a&b=")).toEqual(["a", "b"]);
    expect(unread("/terms?cachebust=9")).toEqual(["cachebust"]);
  });

  it("keeps every parameter a page reads, on the server or in the browser", () => {
    for (const { source, query, clientQuery = [] } of EDGE_CACHE_POLICIES) {
      const path = source.replace(/:\w+/g, "abc");
      for (const name of [...query, ...clientQuery])
        expect(unread(`${path}?${name}=1`)).toEqual([]);
    }
    expect(unread("/shielded?view=shielded")).toEqual([]);
    expect(unread("/charts/difficulty?range=1y")).toEqual([]);
  });

  it("keeps how a link was shared, the router's key and a browser check's own", () => {
    for (const name of [
      "utm_source",
      "utm_campaign",
      "ref",
      "ref_src",
      "fbclid",
      "gclid",
      "msclkid",
      "mc_cid",
      "igshid",
      "_rsc",
      "__cf_chl_tk",
    ]) {
      expect(unread(`/?${name}=1`), name).toEqual([]);
    }
  });

  it("leaves pages that are not shared alone", () => {
    expect(unread("/mempool?page=2&x=1")).toEqual([]);
    expect(unread("/search?q=abc&x=1")).toEqual([]);
    expect(unread("/cross-chain?source=BTC")).toEqual([]);
  });

  it("covers every page whose URL the browser rewrites", () => {
    // `useQueryParam` writes to the URL, so a page rendering it must keep that parameter.
    const users = readdirSync("src/features", { recursive: true })
      .map((file) => `src/features/${String(file)}`)
      .filter((file) => file.endsWith(".tsx") && !file.includes("__tests__"))
      .flatMap((file) =>
        [...readFileSync(file, "utf8").matchAll(/useQueryParam\("(\w+)"\)/g)].map((m) => m[1]!),
      );
    const known = new Set(EDGE_CACHE_POLICIES.flatMap((p) => p.clientQuery ?? []));
    for (const name of users) expect(known.has(name), name).toBe(true);
  });

  it("knows every prerendered page", () => {
    const pages = readdirSync("src/app", { recursive: true })
      .map(String)
      .filter((file) => file.endsWith("page.tsx") && !file.includes("["));
    const prerendered = pages
      .filter((file) => {
        const source = readFileSync(`src/app/${file}`, "utf8");
        return !/searchParams|force-dynamic|force-no-store/.test(source);
      })
      .map((file) => `/${file.replace(/\/?page\.tsx$/, "")}`);
    expect([...STATIC_PAGES].sort()).toEqual(prerendered.sort());
  });
});
