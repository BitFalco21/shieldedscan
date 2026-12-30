import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PoolCard } from "../PoolCard";

describe("PoolCard", () => {
  it("says ZEC can only leave Orchard, which newer pools replaced", () => {
    render(<PoolCard pool={{ pool: "orchard", balanceZat: 1e8 }} sharePct={5} />);
    expect(screen.getByText("NU5 (2022) — exits only since NU6.3")).toBeTruthy();
  });

  it("says so of Sapling only once NU8 has closed it", () => {
    const pool = { pool: "sapling", balanceZat: 1e8 } as const;
    const { rerender } = render(<PoolCard pool={pool} sharePct={5} />);
    expect(screen.queryByText(/exits only/)).toBeNull();
    rerender(<PoolCard pool={pool} sharePct={5} saplingClosed />);
    expect(screen.getByText("2018 — exits only since NU8")).toBeTruthy();
  });
});
