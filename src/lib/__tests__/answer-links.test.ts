import { describe, expect, it } from "vitest";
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
      "https://github.com/evil/zcash/zips",
      "https://user@z.cash/",
      "https://z.cash:8443/",
      "javascript:alert(1)",
      "not a url",
    ]) {
      expect(isAllowedAnswerUrl(bad), bad).toBe(false);
    }
  });
});
