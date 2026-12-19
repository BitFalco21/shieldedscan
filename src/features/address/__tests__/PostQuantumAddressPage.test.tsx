import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { postQuantumAddress, type PostQuantumAddress } from "@/domain";
import { PostQuantumAddressPage } from "../PostQuantumAddressPage";

const LOCK = "36978e25b8c6e43786f921668dc4ac7b1add7dbd779a63f95ce66774ee5a3ca7";
const ADDRESS = postQuantumAddress(LOCK, "mainnet")!;

const info: PostQuantumAddress = {
  kind: "post-quantum",
  address: ADDRESS,
  lock: LOCK,
  balanceZat: 200_000,
  totalReceivedZat: 19_236_540,
  totalSentZat: 19_036_540,
  txCount: 9,
  spendCount: 5,
  firstSeen: { height: 3_687_457, timestamp: 1_765_985_000 },
  lastSeen: { height: 3_687_564, timestamp: 1_765_993_000 },
};

const renderPage = (
  over: Partial<PostQuantumAddress> = {},
  canonical = ADDRESS,
  extra: { hasOrchard?: boolean; expiry?: { height: number | null; time: number | null } } = {},
) =>
  render(
    <PostQuantumAddressPage
      info={{ ...info, ...over }}
      canonicalAddress={canonical}
      hasOrchard={extra.hasOrchard ?? false}
      expiry={extra.expiry ?? null}
      txs={[]}
      now={1_766_000_000}
      priceUsd={400}
      newerHref={null}
      olderHref={null}
      newestHref={null}
      oldestHref={null}
    />,
  );

const text = () => document.body.textContent ?? "";

describe("PostQuantumAddressPage", () => {
  it("names the kind, the public figures, the lock and the signing budget", () => {
    renderPage();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getAllByText("POST-QUANTUM").length).toBeGreaterThan(0);
    expect(text()).toContain("0.002");
    expect(text()).toContain("TRANSACTIONS");
    expect(text()).toContain("3,687,457");
    expect(text()).toContain("3697");
    expect(text()).toMatch(/5\s*spends on chain/);
    expect(text()).toContain("2,097,152");
    // Public figures are priced; nothing is veiled on a transparent address.
    expect(document.querySelectorAll(".redact")).toHaveLength(0);
  });

  it("says a never-paid address has not been seen, never a fabricated block", () => {
    renderPage({ txCount: 0, spendCount: 0, firstSeen: null, lastSeen: null, balanceZat: 0 });
    expect(text()).toMatch(/0\s*spends on chain/);
    expect(text()).not.toContain("3,687,457");
    expect(text()).toContain("never paid yet");
  });

  it("points an address with an Orchard receiver at its post-quantum form", () => {
    renderPage({ address: "tu1withorchard" }, ADDRESS, { hasOrchard: true });
    expect(text()).toContain("also has an Orchard receiver");
  });

  it("never claims an Orchard receiver the address does not carry", () => {
    renderPage({ address: "tu1withexpiry" }, ADDRESS, {
      expiry: { height: 3_700_000, time: null },
    });
    expect(text()).not.toContain("Orchard");
    expect(text()).toContain("written on chain as");
    expect(text()).toContain("Wallets stop paying this address after block\u00a03,700,000.");
  });
});

describe("PostQuantumAddressPage signing budget by spending policy", () => {
  const KEYS = ["aa".repeat(40), "bb".repeat(40), "cc".repeat(40)];

  it("claims a per-key floor for a single-key address", () => {
    renderPage({ policy: { required: 1, keys: [KEYS[0]!] } });
    expect(text()).toMatch(/so at least\s*5\s*of a regular key's/);
  });

  it("claims no per-key count when only some keys need to sign", () => {
    renderPage({ policy: { required: 2, keys: KEYS } });
    expect(text()).toMatch(/Spending takes\s*2 of 3\s*keys, and each key has its own budget/);
    expect(text()).not.toContain("so at least");
  });

  it("applies the floor to each key when every key must sign", () => {
    renderPage({ policy: { required: 3, keys: KEYS } });
    expect(text()).toMatch(/so at least\s*5\s*of each key's/);
  });
});

describe("PostQuantumAddressPage signing budget when the policy is not known", () => {
  it("states the spend count alone, with no floor and no bar, when the policy was not read", () => {
    renderPage();
    expect(text()).toMatch(/5\s*spends on chain\./);
    expect(text()).not.toContain("so at least");
    expect(document.querySelector('svg[viewBox^="0 0 100 "]')).toBeNull();
  });

  it("says a non-standard spending script gives no key's count", () => {
    renderPage({ policy: null });
    expect(text()).toContain("not a standard form");
    expect(text()).not.toContain("so at least");
  });
});

describe("PostQuantumAddressPage budget bar", () => {
  it("draws the bar for a single-key address", () => {
    renderPage({ policy: { required: 1, keys: ["aa".repeat(40)] } });
    expect(document.querySelector('svg[viewBox^="0 0 100 "]')).not.toBeNull();
  });
});
