import { describe, expect, it } from "vitest";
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
      "https://zakura.com/",
      "https://zakura.com/announcements/hinoki/?to=elsewhere",
      "https://zakura.com/announcements/hinoki/more",
      "https://zakura.com.evil.example/announcements/hinoki/",
    ]) {
      expect(isAllowedAnswerUrl(bad), bad).toBe(false);
    }
  });

  it("admits every GitHub discussion the quantum roadmap cites in an allowed repository", () => {
    const cited = QUANTUM_ROADMAP.flatMap((step) => step.sources.map((s) => s.href)).filter(
      (href) => /github\.com\/zcash\/[^/]+\/(?:issues|pull)\//.test(href),
    );
    expect(cited.length).toBeGreaterThan(0);
    for (const href of cited) expect(isAllowedAnswerUrl(href), href).toBe(true);
  });
});
