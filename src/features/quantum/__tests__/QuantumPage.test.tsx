import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  NU7,
  QUANTUM_EXPOSURES,
  QUANTUM_ROADMAP,
  ironwoodShareSeries,
  quantumSupply,
  type IronwoodSharePoint,
  type SupplyBreakdown,
} from "@/domain";
// A test may read the fixture modules directly; app code never does.
import { getSupplyBreakdown } from "@/fixtures";
import { getSupplyDays } from "@/fixtures/chart-series";
import { getQuantumChainAnalytics } from "@/fixtures/quantum-chain";
import { formatCount } from "@/lib/format";
import { QUANTUM_LEDE, QuantumPage } from "../QuantumPage";
import { RoadmapStep } from "../RoadmapStep";

const ZEC = 100_000_000;
const nu7 = NU7.activationHeight.mainnet!;

/** Mainnet past NU7, so Sprout is frozen and left out of circulating supply. */
const postNu7: SupplyBreakdown = {
  height: nu7 + 95_824,
  nsmZat: 402 * ZEC + 7,
  pools: [
    { pool: "transparent", balanceZat: 12_129_822 * ZEC + 66_000_000 },
    { pool: "lockbox", balanceZat: 80_427 * ZEC },
    { pool: "sprout", balanceZat: 12_224 * ZEC + 49_000_000 },
    { pool: "sapling", balanceZat: 256_375 * ZEC + 60_000_000 },
    { pool: "orchard", balanceZat: 312_540 * ZEC + 45_000_000 },
    { pool: "ironwood", balanceZat: 4_284_686 * ZEC + 10_000_000 },
  ],
};

const series: IronwoodSharePoint[] = [
  { timestamp: Date.parse("2026-07-28T00:00:00Z") / 1000, pct: 3.12 },
  { timestamp: Date.parse("2026-07-29T00:00:00Z") / 1000, pct: 7.2 },
  { timestamp: Date.parse("2026-12-02T00:00:00Z") / 1000, pct: 88.28 },
];

const text = () => document.body.textContent ?? "";

describe("QuantumPage", () => {
  it("states the ZEC in post-quantum coins once, at its block, and says so when it cannot be read", () => {
    const { unmount } = render(
      <QuantumPage
        chain={getQuantumChainAnalytics()}
        supply={quantumSupply(postNu7, "mainnet")}
        shareSeries={series}
      />,
    );
    const panel = () =>
      screen.getByRole("heading", { name: "Post-quantum coins since NU8" }).closest("section")!;
    expect(panel().textContent).toContain("128.94 ZEC");
    expect(panel().textContent).toContain("block\u00a03,693,877 · 19\u00a0Dec\u00a02026");
    // One live reading only: the stat cards no longer repeat it.
    expect(screen.queryByText("In post-quantum coins")).toBeNull();
    unmount();
    render(
      <QuantumPage chain={null} supply={quantumSupply(postNu7, "mainnet")} shareSeries={series} />,
    );
    expect(panel().textContent).toContain("could not be read");
  });

  it("tells an unread daily record and a split not stored yet from a quiet one", () => {
    const read = getQuantumChainAnalytics();
    const { unmount } = render(
      <QuantumPage
        chain={{ ...read, keyShareHistory: null, failed: ["keyShareHistory"] }}
        supply={quantumSupply(postNu7, "mainnet")}
        shareSeries={series}
      />,
    );
    expect(text()).toContain("The daily record could not be read just now.");
    expect(text()).not.toContain("Nothing recorded yet.");
    unmount();
    const second = render(
      <QuantumPage chain={null} supply={quantumSupply(postNu7, "mainnet")} shareSeries={series} />,
    );
    expect(text()).toContain("The daily record could not be read just now.");
    expect(text()).toContain("The split of the transparent pool could not be read just now.");
    second.unmount();
    render(
      <QuantumPage
        chain={{ ...read, keyStatus: null, spendCost: null, keyShareHistory: [], failed: [] }}
        supply={quantumSupply(postNu7, "mainnet")}
        shareSeries={series}
      />,
    );
    expect(screen.getAllByText("Computed hourly; the first read is not stored yet.")).toHaveLength(
      2,
    );
    expect(text()).toContain("Nothing recorded yet.");
  });

  it("opens with the exact sentence, one h1, and every live figure at its block", () => {
    render(
      <QuantumPage chain={null} supply={quantumSupply(postNu7, "mainnet")} shareSeries={series} />,
    );
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(text()).toContain(QUANTUM_LEDE);
    expect(QUANTUM_LEDE).toMatch(/^Zcash is not yet quantum-secure\./);
    expect(text()).toContain(`Pool balances at block ${formatCount(postNu7.height)}`);
    expect(text()).toContain(`The Ironwood pool, at block ${formatCount(postNu7.height)}.`);
    // One sentence carries the limit: the figure is an upper bound.
    expect(text()).toContain(
      "That protocol is not deployed yet. An upper bound: wallets build and check notes this way, but the spend proof does not, so a note made by other software might not be recoverable.",
    );
    expect(text()).toContain("daily closes since NU6.3 (28 Jul 2026)");
  });

  it("shows the hero's parts adding up to its total, and names what circulating leaves out", () => {
    render(
      <QuantumPage chain={null} supply={quantumSupply(postNu7, "mainnet")} shareSeries={series} />,
    );
    expect(text()).toContain("4,284,686 ZEC");
    expect(text()).toMatch(/25\.2% of circulating supply · 4,284,686 of 16,983,425 ZEC/);
    const rows = Array.from(document.querySelectorAll("[data-part]"));
    expect(rows.map((r) => r.getAttribute("data-part"))).toEqual([
      "ironwood",
      "orchard-sapling",
      "transparent",
    ]);
    const whole = rows.map((r) =>
      Number(r.querySelectorAll("dd")[0]!.textContent!.replace(/,/g, "")),
    );
    expect(whole.reduce((a, b) => a + b, 0)).toBe(16_983_425);
    const pct = rows.map((r) => Number(r.querySelectorAll("dd")[1]!.textContent!.replace("%", "")));
    expect(Math.round(pct.reduce((a, b) => a + b, 0) * 10)).toBe(1000);
    expect(text()).toContain(
      "Circulating supply leaves out the NU6 lockbox (80,427 ZEC), the NSM balance (402 ZEC) and Sprout (below).",
    );
  });

  it("states the three cards with both terms, and Sprout as frozen, not burned", () => {
    render(
      <QuantumPage chain={null} supply={quantumSupply(postNu7, "mainnet")} shareSeries={series} />,
    );
    expect(text()).toContain("Ironwood's share of shielded value, Sprout excluded");
    // Sprout was spendable before NU7, so neither the card nor the chart claims "spendable".
    expect(text()).not.toMatch(/spendable shielded value/);
    expect(text()).toContain("88.3%");
    expect(text()).toContain("4,284,686 of 4,853,602 ZEC");
    expect(text()).toContain("568,916 ZEC");
    expect(text()).toContain("312,540 Orchard · 256,376 Sapling");
    expect(text()).toContain("Frozen in Sprout");
    expect(text()).toContain("12,224 ZEC");
    expect(text()).toContain(
      `Unspendable since NU7, block\u00a0${formatCount(nu7)}. Not burned, and may never be re-enabled.`,
    );
    // Without the chain read, the chain sections say so rather than estimate anything.
    expect(text()).toContain("The split of the transparent pool could not be read just now.");
    expect(text()).not.toMatch(/measuring/i);
  });

  it("renders every step with a badge, a five-stage track, its sources and the day checked", () => {
    render(
      <QuantumPage chain={null} supply={quantumSupply(postNu7, "mainnet")} shareSeries={series} />,
    );
    expect(text()).toContain("only live and scheduled rows have a set mainnet height");
    const steps = document.querySelectorAll("li[data-step]");
    expect(steps).toHaveLength(QUANTUM_ROADMAP.length);
    steps.forEach((li, i) => {
      const step = QUANTUM_ROADMAP[i]!;
      expect(li.textContent).toContain(step.title);
      expect(li.textContent).toContain(step.when);
      expect(li.querySelectorAll("ol > li")).toHaveLength(5);
      expect(li.querySelector('[aria-current="step"]')!.textContent).toBe(step.stage);
      const links = li.querySelectorAll("a");
      expect(links).toHaveLength(step.sources.length);
      for (const a of links) {
        expect(a.getAttribute("rel")).toBe("noreferrer");
        expect(a.getAttribute("target")).toBe("_blank");
      }
      expect(li.querySelector("time")!.getAttribute("datetime")).toBe(step.verifiedOn);
    });
  });

  it("renders the four not-protected blocks as the constant words them", () => {
    render(
      <QuantumPage chain={null} supply={quantumSupply(postNu7, "mainnet")} shareSeries={series} />,
    );
    expect(text()).toContain("Not protected yet");
    expect(text()).not.toContain("in every pool including Ironwood");
    for (const e of QUANTUM_EXPOSURES) {
      expect(text()).toContain(e.title);
      expect(text()).toContain(e.text);
    }
  });

  it("states no figure when the reads fail, and keeps the plan and the exposures", () => {
    render(<QuantumPage chain={null} supply={null} shareSeries={null} />);
    expect(text()).toContain("The pool balances could not be read just now");
    expect(text()).toContain("The daily pool balances could not be read just now");
    expect(screen.getAllByText("unavailable").length).toBeGreaterThanOrEqual(3);
    expect(document.querySelectorAll(".redact")).toHaveLength(0);
    expect(text()).not.toMatch(/\d{1,3}(,\d{3})+ ZEC/);
    expect(document.querySelectorAll("li[data-step]")).toHaveLength(QUANTUM_ROADMAP.length);
    expect(text()).toContain(QUANTUM_EXPOSURES[0]!.text);
    // With no read there is no height, so the Sprout card cannot say whether NU7 has passed.
    expect(text()).not.toMatch(/Frozen|Unspendable|re-enabled/);
    expect(screen.getByText("Sprout")).toBeTruthy();
  });

  it("keeps Sprout in the bar while it is still spendable, on a chain before NU7", () => {
    const fixture = getSupplyBreakdown();
    expect(fixture.height).toBeLessThan(nu7);
    render(
      <QuantumPage chain={null} supply={quantumSupply(fixture, "mainnet")} shareSeries={series} />,
    );
    const ids = Array.from(document.querySelectorAll("[data-part]")).map((r) =>
      r.getAttribute("data-part"),
    );
    expect(ids).toContain("sprout");
    expect(text()).toContain("In Sprout");
    expect(text()).toMatch(/leaves out the NU6 lockbox \([\d,]+ ZEC\) and the NSM balance/);
  });
});

describe("the fixture's daily closes", () => {
  /*
   * The fixture chain has to reach past NU6.3, or the chart renders in no preview build and no
   * e2e run. It ends where the cards stand, so the chart and the card agree.
   */
  it("reach past NU6.3, rise, and end on the supply breakdown's share", () => {
    // A fixed "now" past the fixture's pinned last close, so nothing here moves with the clock.
    const now = Date.parse("2026-12-15T00:00:00Z") / 1000;
    const days = getSupplyDays();
    expect(days.at(-1)!.timestamp).toBe(Date.parse("2026-11-30T00:00:00Z") / 1000);
    const series = ironwoodShareSeries(days, now);
    expect(series.length).toBeGreaterThan(30);
    expect(series[0]!.timestamp).toBe(Date.parse("2026-07-28T00:00:00Z") / 1000);
    const pcts = series.map((p) => p.pct!);
    expect(pcts.every((p, i) => i === 0 || p >= pcts[i - 1]!)).toBe(true);
    expect(pcts[0]).toBeLessThan(pcts.at(-1)!);
    const card = quantumSupply(getSupplyBreakdown(), "mainnet")!.ironwoodShareOfIosPct!;
    expect(pcts.at(-1)).toBeCloseTo(card, 6);
  });

  /** Mainnet from NU8 (3,685,000): Bonsai is live there, and the FDLDF lockbox is left out too. */
  it("shows Bonsai live and names the FDLDF lockbox once mainnet passes NU8", () => {
    const postNu8: SupplyBreakdown = {
      ...postNu7,
      height: 3_685_100,
      pools: [...postNu7.pools, { pool: "fdldf", balanceZat: 101 * 4_166_666 }],
    };
    render(
      <QuantumPage chain={null} supply={quantumSupply(postNu8, "mainnet")} shareSeries={series} />,
    );
    const bonsai = document.querySelector('li[data-step="bonsai-transparent-signatures"]')!;
    expect(bonsai.querySelector('[aria-current="step"]')!.textContent).toBe("mainnet");
    expect(bonsai.textContent).toContain("live");
    expect(text()).toMatch(/the FDLDF lockbox \(4 ZEC\)/);
  });

  /** No step is scheduled today; the next one must still read as scheduled until its height. */
  it("renders a scheduled step as scheduled, then live at its height", () => {
    const step = {
      ...QUANTUM_ROADMAP.find((s) => s.status === "research")!,
      status: "scheduled" as const,
      stage: "testnet" as const,
      mainnetHeight: 4_000_000,
    };
    const { container, rerender } = render(<RoadmapStep step={step} height={3_999_999} />);
    expect(container.textContent).toContain("scheduled");
    expect(container.querySelector('[aria-current="step"]')!.textContent).toBe("testnet");
    rerender(<RoadmapStep step={step} height={4_000_000} />);
    expect(container.textContent).not.toContain("scheduled");
    expect(container.querySelector('[aria-current="step"]')!.textContent).toBe("mainnet");
  });

  it("leaves the FDLDF lockbox out of the note before NU8", () => {
    render(
      <QuantumPage chain={null} supply={quantumSupply(postNu7, "mainnet")} shareSeries={series} />,
    );
    expect(text()).not.toMatch(/FDLDF lockbox/);
  });
});
