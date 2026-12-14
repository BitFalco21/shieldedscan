import { describe, expect, it } from "vitest";
import { CURRENT_UPGRADE } from "@/domain";
import { chartBySlug } from "../catalog";
import { chartLegend } from "../chart-legend";

/** The chart judges the upgrade the /network/upgrade tab judges, so the two cannot disagree. */
describe("the upgrade-readiness chart", () => {
  it("names the current upgrade in its title, text and legend", () => {
    const chart = chartBySlug("upgrade-readiness");
    expect(chart?.title).toBe(`${CURRENT_UPGRADE.name} readiness`);
    const text = chart?.description.join(" ") ?? "";
    expect(text).toContain(CURRENT_UPGRADE.name);
    expect(text).not.toContain("NU7");
    const labels = chartLegend("upgrade-readiness").map((l) => l.label);
    expect(labels).toContain(`Declare ${CURRENT_UPGRADE.minProtocolVersion.mainnet}+`);
  });
});
