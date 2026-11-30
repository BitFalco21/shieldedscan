import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { wokenWindow, type OldCoinsSpent } from "@/domain/awakenings";
import { getWokenSeries } from "@/fixtures/coin-age";
import { formatZecWhole } from "@/lib/format";
import { AwakeningsPage } from "../AwakeningsPage";

const href = (w: string) => `/awakenings?window=${w}`;

function spent(from: string | null, interval: "day" | "month"): OldCoinsSpent {
  return { ...wokenWindow(getWokenSeries(), { from, to: null, interval }), windowDays: 30 };
}

const card = (label: string) => screen.getByText(label).closest(".stat-card") as HTMLElement;

describe("AwakeningsPage", () => {
  it("states what woke, its oldest band and what is still unspent, from the window it was given", () => {
    const s = spent("2026-06-12", "day");
    const totals = s.totals!;
    render(<AwakeningsPage spent={s} range="30d" href={href} />);
    expect(within(card("REVIVED · 1Y+")).getByText(formatZecWhole(totals.valueZat))).toBeTruthy();
    const five = totals.bands.find((b) => b.key === "5y")!.valueZat;
    expect(within(card("5+ YEARS OLD")).getByText(formatZecWhole(five))).toBeTruthy();
    const old = s.unspentOverOneYear!;
    const still = card("STILL UNSPENT 1+ YEAR");
    expect(within(still).getByText(formatZecWhole(old.valueZat))).toBeTruthy();
    expect(still.textContent).toMatch(/% of transparent ZEC/);
    const counted = screen.getByText(/Whole days counted:/).textContent!.replace(/\s+/g, " ");
    expect(counted).toBe(`Whole days counted: ${s.counted!.from} to ${s.counted!.to} · 30 days`);
    expect(screen.getByText("SPENT, BY DAY")).toBeTruthy();
  });

  it("lists every age band in both panels, each with its share", () => {
    render(<AwakeningsPage spent={spent("2026-06-12", "day")} range="30d" href={href} />);
    for (const title of ["SPENT, BY AGE", "STILL UNSPENT, BY AGE"]) {
      const panel = screen.getByText(title).closest("section")!;
      for (const label of ["1–2 years", "2–3 years", "3–5 years", "5 years or more"]) {
        expect(panel.textContent).toContain(label);
      }
      expect(panel.textContent).toMatch(/\d+\.\d%/);
    }
  });

  it("never calls spent coins sold", () => {
    const { container } = render(
      <AwakeningsPage spent={spent(null, "month")} range="all" href={href} />,
    );
    expect(container.textContent).not.toMatch(/(?<!not )\b(?:sold|whales?|sell pressure)\b/i);
    expect(screen.getByText("SPENT, BY MONTH")).toBeTruthy();
  });

  it("says unavailable, never zero, for a window with no counted day yet", () => {
    const s = {
      ...wokenWindow(getWokenSeries(), { from: "2026-07-12", to: "2026-07-13", interval: "day" }),
      windowDays: 1,
    };
    expect(s.totals).toBeNull();
    render(<AwakeningsPage spent={s} range="7d" href={href} />);
    // The label itself carries "1Y"; the value must hold no figure.
    expect(card("REVIVED · 1Y+").textContent!.replace("REVIVED · 1Y+", "")).not.toMatch(/\d/);
    expect(screen.getByText("No whole day is counted yet.")).toBeTruthy();
  });

  it("keeps the page and its controls when the window cannot be read", () => {
    render(<AwakeningsPage spent={null} range="30d" href={href} />);
    expect(screen.getByRole("navigation", { name: /window/i })).toBeTruthy();
    expect(screen.queryByText("REVIVED · 1Y+")).toBeNull();
  });
});
