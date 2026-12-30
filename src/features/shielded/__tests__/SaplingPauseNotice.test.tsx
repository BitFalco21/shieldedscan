import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SAPLING_PAUSE } from "@/domain/quantum-roadmap";

const site = vi.hoisted(() => ({ network: "mainnet" }));
vi.mock("@/lib/network", async (original) => ({
  ...(await original<typeof import("@/lib/network")>()),
  get network() {
    return site.network;
  },
}));

import { SaplingPauseNotice } from "../SaplingPauseNotice";

describe("the Sapling pause line", () => {
  beforeEach(() => {
    site.network = "mainnet";
  });

  it("words the pause as a proposal, says whose request it is, and links the details", () => {
    const { container } = render(<SaplingPauseNotice height={SAPLING_PAUSE.height - 1} />);
    expect(container.textContent).toBe(
      "proposed A temporary pause of Sapling on 12 January 2027, or sooner if attacks improve. The ten organisations behind it ask holders to move their ZEC out first. what is proposed",
    );
    expect(screen.getByRole("link").getAttribute("href")).toBe("/quantum#sapling-pause");
  });

  it("is gone from the proposed block on, and never shown on testnet", () => {
    const { container, rerender } = render(<SaplingPauseNotice height={SAPLING_PAUSE.height} />);
    expect(container.innerHTML).toBe("");
    site.network = "testnet";
    rerender(<SaplingPauseNotice height={SAPLING_PAUSE.height - 1} />);
    expect(container.innerHTML).toBe("");
  });
});
