import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Block } from "@/domain";

/** The activation banner on `/block/[id]`: the exact height, on the right network, only. */

const net = vi.hoisted(() => ({ name: "mainnet" as "mainnet" | "testnet" }));
vi.mock("@/lib/network", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/network")>();
  return {
    ...actual,
    get network() {
      return net.name;
    },
    get isTestnet() {
      return net.name === "testnet";
    },
  };
});

const { BlockDetailPage } = await import("../BlockDetailPage");

const base: Block = {
  height: 0,
  hash: "b1".repeat(32),
  prevHash: "b0".repeat(32),
  timestamp: 1_783_875_480,
  sizeBytes: 4000,
  txids: [],
  composition: { transparentTxs: 0, mixedTxs: 0, shieldedTxs: 0 },
  version: 4,
  difficulty: 146_914_688.75,
  bits: "1c00e9e0",
  nonce: "4e".repeat(32),
  merkleRoot: "4d".repeat(32),
  finalSaplingRoot: "5a".repeat(32),
  finalOrchardRoot: "04".repeat(32),
  miner: { kind: "transparent", address: "t1TheMiner" },
  coinbaseTag: null,
  fundingStreams: [],
  blockRewardZat: 125_000_000,
  totalFeeZat: 0,
};

function renderAt(height: number) {
  render(
    <BlockDetailPage
      block={{ ...base, height }}
      txs={[]}
      tipHeight={height + 10}
      oldestHeight={0}
    />,
  );
}

const banner = () => screen.queryByRole("region", { name: /activated at this block/ });

beforeEach(() => {
  net.name = "mainnet";
});

describe("BlockDetailPage upgrade banner", () => {
  it("names NU5 on mainnet's activation block, linking the shielded pools", () => {
    renderAt(1_687_104);
    const region = banner()!;
    expect(
      within(region).getByRole("heading", { name: "NU5 activated at this block" }),
    ).toBeDefined();
    expect(within(region).getByText(/Orchard shielded pool/)).toBeDefined();
    expect(
      within(region)
        .getAllByRole("link")
        .map((a) => a.getAttribute("href")),
    ).toEqual(["/shielded"]);
  });

  it.each([1_687_103, 1_687_105])("draws nothing at %i", (height) => {
    renderAt(height);
    expect(banner()).toBeNull();
  });

  it("links NU7 to the upgrade and halving pages on mainnet", () => {
    renderAt(3_543_405);
    const links = within(banner()!).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/network/upgrade", "/halving"]);
  });

  it("drops links to pages testnet does not serve", () => {
    net.name = "testnet";
    renderAt(4_465_026);
    expect(
      within(banner()!).getByRole("heading", { name: "NU7 activated at this block" }),
    ).toBeDefined();
    expect(within(banner()!).queryByRole("link")).toBeNull();
  });

  it("names NU8 at mainnet's activation height, with the quantum and upgrade pages", () => {
    renderAt(3_685_000);
    const region = banner()!;
    expect(
      within(region).getByRole("heading", { name: "NU8 activated at this block" }),
    ).toBeDefined();
    expect(
      within(region)
        .getAllByRole("link")
        .map((a) => a.getAttribute("href")),
    ).toEqual(["/quantum", "/network/upgrade"]);
  });

  it("names NU8 at testnet's activation height", () => {
    net.name = "testnet";
    renderAt(4_726_000);
    const region = banner()!;
    expect(
      within(region).getByRole("heading", { name: "NU8 activated at this block" }),
    ).toBeDefined();
    expect(within(region).getByText(/Post-quantum transparent spends/)).toBeDefined();
    // `/quantum` and `/network/upgrade` are mainnet-only.
    expect(within(region).queryByRole("link")).toBeNull();
  });

  it("keeps the networks apart", () => {
    renderAt(4_726_000);
    expect(banner()).toBeNull();
    net.name = "testnet";
    renderAt(3_543_405);
    expect(banner()).toBeNull();
  });

  it("links Sapling's testnet activation to the shielded pools, which testnet serves", () => {
    net.name = "testnet";
    renderAt(280_000);
    expect(
      within(banner()!)
        .getAllByRole("link")
        .map((a) => a.getAttribute("href")),
    ).toEqual(["/shielded"]);
  });
});
