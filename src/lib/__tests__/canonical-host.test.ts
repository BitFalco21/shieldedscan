import { describe, expect, it } from "vitest";
import { canonicalRedirectUrl } from "../canonical-host";

const ORIGIN = "https://shieldedscan.xyz";
const redirect = (url: string) => canonicalRedirectUrl(new URL(url), ORIGIN);

describe("canonicalRedirectUrl", () => {
  it.each([
    "shieldedscan.netlify.app",
    "main--shieldedscan.netlify.app",
    "shieldedscan-testnet.netlify.app",
    "main--shieldedscan-testnet.netlify.app",
  ])("sends %s to the canonical origin, page and query kept", (host) => {
    expect(redirect(`https://${host}/txs?kind=mixed&before=abc`)).toBe(
      `${ORIGIN}/txs?kind=mixed&before=abc`,
    );
  });

  it.each([
    "https://shieldedscan.xyz/txs",
    "https://testnet.shieldedscan.xyz/txs",
    "http://localhost:3000/txs",
    // A deploy's own permalink is how that deploy is verified.
    "https://65f0c0ffee--shieldedscan.netlify.app/txs",
    "https://shieldedscan.netlify.app.example.com/txs",
  ])("leaves %s alone", (url) => {
    expect(redirect(url)).toBeNull();
  });

  it("never redirects a host to itself", () => {
    const url = new URL("https://shieldedscan.netlify.app/txs");
    expect(canonicalRedirectUrl(url, "https://shieldedscan.netlify.app")).toBeNull();
  });

  it("cannot be pointed at another host through the path", () => {
    const target = redirect("https://shieldedscan.netlify.app//evil.example/x");
    expect(new URL(target ?? "").origin).toBe(ORIGIN);
  });
});
