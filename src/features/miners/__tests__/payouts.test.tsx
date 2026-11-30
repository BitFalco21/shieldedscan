import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { MinersOverview } from "@/domain";
import { getMinersOverview } from "@/fixtures/miners";
import { MinersTiles } from "../MinersTiles";
import { PoolTable } from "../PoolTable";
import { allPayouts, grouped } from "../miners-view";

/**
 * What the page states as paid to miners: the transparent addresses and the shielded coinbases
 * together, a shielded coinbase's amount as a number (ZIP 213 hides only its payee), and a sum
 * only where it covers every block the window holds.
 */

const base = getMinersOverview("7d");
const over = (o: Partial<MinersOverview>): MinersOverview => ({ ...base, ...o });

const tile = (o: MinersOverview) => {
  render(<MinersTiles overview={o} grouped={grouped(o)} livePriceUsd={500} />);
  return screen.getByText("PAID TO MINERS").closest("div")!.parentElement!;
};
const totalRow = (o: MinersOverview) => {
  render(<PoolTable overview={o} livePriceUsd={500} />);
  return screen.getByText("all blocks").closest("tr")!;
};

describe("allPayouts", () => {
  it("adds the shielded coinbases to the transparent addresses over every block", () => {
    const all = allPayouts(base);
    expect(all.rewardZat).toBe(base.transparent.rewardZat! + base.shielded!.rewardZat!);
    expect(all.blocks).toBe(base.blocks);
    expect(all.complete).toBe(true);
  });

  it("states no sum without the shielded figure, never a transparent-only one", () => {
    expect(allPayouts(over({ shielded: undefined })).rewardZat).toBeNull();
    const unread = { ...base.shielded!, rewardZat: null };
    expect(allPayouts(over({ shielded: unread })).rewardZat).toBeNull();
  });

  it("needs no shielded figure when the window holds no shielded coinbase", () => {
    const o = over({ shieldedBlocks: 0, shielded: undefined, blocks: base.transparent.blocks });
    expect(allPayouts(o)).toMatchObject({ rewardZat: base.transparent.rewardZat, complete: true });
  });

  it("is not complete over a window with bare-key or unrecorded blocks", () => {
    expect(allPayouts(over({ noAddressBlocks: 5, blocks: base.blocks + 5 })).complete).toBe(false);
    expect(allPayouts(over({ unrecordedBlocks: 2, blocks: base.blocks + 2 })).complete).toBe(false);
  });
});

describe("the payout figures on /miners", () => {
  it("shows the shielded coinbases' reward as a number, never the redaction bar", () => {
    render(<PoolTable overview={base} livePriceUsd={500} />);
    const row = screen.getByText("shielded coinbase").closest("tr")!;
    expect(row.querySelector(".redact")).toBeNull();
    expect(row.textContent).toMatch(/\d/);
  });

  it("totals every block when the sum covers them all", () => {
    expect(within(totalRow(base)).queryByText("unavailable")).toBeNull();
    expect(tile(base).textContent).not.toMatch(/ of /);
  });

  it("names the blocks a partial sum covers, and the table states no total", () => {
    const o = over({ noAddressBlocks: 5, blocks: base.blocks + 5 });
    expect(within(totalRow(o)).getAllByText("unavailable").length).toBeGreaterThan(0);
  });

  it("the tile names the blocks a partial sum covers", () => {
    const o = over({ noAddressBlocks: 5, blocks: base.blocks + 5 });
    expect(tile(o).textContent).toMatch(/from [\d,]+ of [\d,]+ blocks/);
  });
});
