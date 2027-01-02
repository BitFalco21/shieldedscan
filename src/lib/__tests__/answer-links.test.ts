import { describe, expect, it } from "vitest";
import { ECOSYSTEM_ENTRIES } from "@/domain/ecosystem";
import { ECOSYSTEM_LINKS } from "@/domain/ecosystem-links.generated";
import { QUANTUM_ROADMAP } from "@/domain/quantum-roadmap";
import { isAllowedAnswerUrl } from "../answer-links";

describe("isAllowedAnswerUrl", () => {
  it("admits the exact hosts and the exact repositories", () => {
    for (const ok of [
      "https://z.cash/",
      "https://zips.z.cash/zip-2005",
      "https://tachyon.z.cash/roadmap/",
      "https://electriccoin.co/blog/",
      "https://shieldedscan.xyz/quantum",
      "https://github.com/zcash/zips",
      "https://github.com/zcash/zips/issues/1302",
      "https://github.com/zcash/librustzcash/blob/main/README.md",
      "https://github.com/zcash/zips/blob/main/zips/zip-0317.rst",
      "https://github.com/zcash/zcash/blob/master/doc/book/src/user/security-warnings.md",
      "https://github.com/ShieldedLabs/zero-indexer",
      "https://github.com/ShieldedLabs/zero-indexer/blob/main/AUDITING.md",
      "https://github.com/BitFalco21/shieldedscan/tree/main/docs/hub-rebuilds/v0.3.0",
    ]) {
      expect(isAllowedAnswerUrl(ok), ok).toBe(true);
    }
  });

  it("refuses subdomains, lookalikes, other repositories and other schemes", () => {
    for (const bad of [
      "http://z.cash/",
      "https://evil.z.cash/",
      "https://z.cash.evil.example/",
      "https://docs.electriccoin.co/",
      "https://www.zips.z.cash/",
      "https://github.com/zcash",
      "https://github.com/zcash/",
      "https://github.com/zcash/some-new-repo",
      "https://github.com/zcash-evil/zips",
      "https://github.com/ShieldedLabs/another-repo",
      "https://github.com/BitFalco21/shieldedscan/issues/1",
      "https://github.com/BitFalco21/shieldedscan/pull/1",
      "https://github.com/BitFalco21/shieldedscan/tree/main/../../../../evil/repo",
      "https://github.com/BitFalco21/shieldedscan/tree/mainly",
      "https://github.com/ShieldedLabs/zero-indexer/blob/0123456789abcdef0123456789abcdef01234567/x",
      "https://github.com/ShieldedLabs/zero-indexer/discussions/2",
      "https://github.com/ZcashFoundation/zebra",
      "https://github.com/zcash/zips/issues/9999",
      "https://github.com/zcash/zcash/pull/1#issuecomment-1",
      "https://github.com/zcash/zcash/discussions/2",
      "https://github.com/zcash/librustzcash/wiki",
      "https://github.com/zcash/halo2/blob/0123456789abcdef0123456789abcdef01234567/README.md",
      "https://github.com/zcash/halo2/tree/patch-1",
      "https://github.com/evil/zcash/zips",
      "https://user@z.cash/",
      "https://z.cash:8443/",
      "javascript:alert(1)",
      "not a url",
    ]) {
      expect(isAllowedAnswerUrl(bad), bad).toBe(false);
    }
  });

  it("admits the one cited page of a host that is otherwise not linkable", () => {
    expect(isAllowedAnswerUrl("https://zakura.com/announcements/hinoki/")).toBe(true);
    for (const bad of [
      "https://zakura.com/announcements/",
      "https://zakura.com/announcements/hinoki/?to=elsewhere",
      "https://zakura.com/announcements/hinoki/more",
      "https://zakura.com.evil.example/announcements/hinoki/",
    ]) {
      expect(isAllowedAnswerUrl(bad), bad).toBe(false);
    }
  });

  it("holds the addresses of /ecosystem, generated anew with every entry", () => {
    // `python3 scripts/ecosystem/fetch-logos.py --manifest-only` writes them.
    expect(ECOSYSTEM_LINKS).toEqual(ECOSYSTEM_ENTRIES.map((e) => e.url));
  });

  it("admits each listed project by its own address, with or without the last slash", () => {
    for (const { url } of ECOSYSTEM_ENTRIES) {
      expect(isAllowedAnswerUrl(url), url).toBe(true);
      expect(isAllowedAnswerUrl(url.replace(/\/$/, "")), url).toBe(true);
      expect(isAllowedAnswerUrl(url.replace("://www.", "://")), url).toBe(true);
    }
  });

  it("admits nothing else on a listed project's host, and nothing added to its address", () => {
    // Open to more than one page by the older rules above.
    const open =
      /^https:\/\/(?:(?:[a-z]+\.)?z\.cash|electriccoin\.co|shieldedscan\.xyz|github\.com\/zcash\/(?:zips|zcash|librustzcash|orchard|sapling-crypto|halo2|ironwood))(?:\/|$)/;
    const closed = ECOSYSTEM_ENTRIES.filter(({ url }) => !open.test(url));
    expect(closed.length).toBeGreaterThan(150);
    for (const { url } of closed) {
      const u = new URL(url);
      const path = u.pathname.replace(/\/$/, "");
      for (const bad of [
        `${url}?q=what-was-said`,
        `${url}?`,
        `${url}#what-was-said`,
        `${url}#`,
        // A browser sends these in the path, where `trim` would hide them from the check.
        `${url}\u2003\u2002`,
        `${url}\u00a0`,
        `\u3000${url}`,
        // Opened from a page of ours, these two are addresses on our own site.
        url.replace("https://", "https:"),
        url.replace("https://", "https:/"),
        `https://${u.hostname}${path}/what-was-said`,
        `https://what-was-said.${u.hostname}${path}`,
        `https://${u.hostname}.evil.example${path}`,
        `https://${u.hostname}:8443${path}`,
        `https://who@${u.hostname}${path}`,
        url.replace("https:", "http:"),
      ])
        expect(isAllowedAnswerUrl(bad), bad).toBe(false);
    }
    for (const bad of [
      "https://x.com/",
      "https://x.com/RogueInfraHelp",
      "https://x.com/RogueInfra/status/1",
      "https://github.com/",
      "https://www.veilxapp.xyz/",
    ])
      expect(isAllowedAnswerUrl(bad), bad).toBe(false);
  });

  it("admits every GitHub discussion the quantum roadmap cites in an allowed repository", () => {
    const cited = QUANTUM_ROADMAP.flatMap((step) => step.sources.map((s) => s.href)).filter(
      (href) => /github\.com\/zcash\/[^/]+\/(?:issues|pull)\//.test(href),
    );
    expect(cited.length).toBeGreaterThan(0);
    for (const href of cited) expect(isAllowedAnswerUrl(href), href).toBe(true);
  });

  it("still links a section of a Zcash repository's file, and any address of our own", () => {
    for (const href of [
      "https://github.com/zcash/zips/blob/main/zips/zip-0317.rst#fee-calculation",
      "https://github.com/zcash/zips/pull/1499#issuecomment-1",
      "https://shieldedscan.xyz/search?q=é",
    ])
      expect(isAllowedAnswerUrl(href), href).toBe(true);
  });
});
