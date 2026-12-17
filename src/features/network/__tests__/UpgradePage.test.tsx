import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fixtureDataSource } from "@/data/fixture-source";
import { NU7, NU7_RELEASES } from "@/domain";
import { UpgradePage } from "../upgrade/UpgradePage";

const releases = await fixtureDataSource.getNetworkReleases();

describe("UpgradePage", () => {
  it("judges NU8 by default, at its mainnet height and the release notes' minimum", () => {
    const { container } = render(<UpgradePage releases={releases} />);
    const headline = container.querySelector("[data-upgrade-headline]")!.textContent!;
    expect(headline).toMatch(/^0 of 40 answering nodes run a release that can activate NU8/);
    expect(container.textContent).toContain("The mainnet activation height is 3,685,000.");
    expect(container.textContent).toContain("declare 170210+");
    expect(container.textContent).toContain("Zakura 1.10.0+");
    // The minimum is attributed to where it was read: the release notes, not a ZIP's requirement.
    expect(container.textContent).toContain("the minimum, per Zakura v1.10.0's release notes");
  });

  it("states the activation in the past tense once the tip has passed it", () => {
    const at = (tipHeight: number) =>
      render(<UpgradePage releases={{ ...releases, tipHeight }} />).container.textContent!;
    expect(at(3_684_999)).toContain("The mainnet activation height is 3,685,000.");
    const after = at(3_685_000);
    expect(after).toContain("run a release that follows NU8.");
    expect(after).toContain("NU8 activated on mainnet at block 3,685,000.");
    expect(after).toContain("Zebra 8.0.0+");
  });

  it("leads with the strict figure: declaring the protocol is not running a carrying release", () => {
    const { container } = render(
      <UpgradePage releases={releases} upgrade={NU7} upgradeReleases={NU7_RELEASES} />,
    );
    const headline = container.querySelector("[data-upgrade-headline]")!.textContent!;
    expect(headline).toMatch(/^0 of 40 answering nodes run a release that can activate NU7/);
    expect(container.textContent).toContain("The mainnet activation height is 3,543,405.");
    // Fixture Zakura 1.5/1.6 declare 170190 without being ready — the case the tab exists for.
    expect(container.querySelectorAll('[data-release-state="ready"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-release-state="declares"]').length).toBeGreaterThan(0);
  });

  it("states the protocol-version count separately and never as readiness", () => {
    const { container } = render(
      <UpgradePage releases={releases} upgrade={NU7} upgradeReleases={NU7_RELEASES} />,
    );
    expect(container.textContent).toContain("declare 170190+");
    expect(container.textContent).toContain("The protocol version alone is not readiness");
    expect(container.textContent).not.toMatch(/\d+% ready/);
  });

  it("counts a release as ready once one carries the mainnet height", () => {
    const { container } = render(
      <UpgradePage
        releases={releases}
        upgrade={{ ...NU7, activationHeight: { ...NU7.activationHeight, mainnet: 3_600_000 } }}
        upgradeReleases={[
          {
            client: "Zakura",
            firstVersion: "1.6.0",
            network: "mainnet",
            source: "https://example.invalid/notes",
            verifiedOn: "2026-10-21",
          },
        ]}
      />,
    );
    const headline = container.querySelector("[data-upgrade-headline]")!.textContent!;
    expect(headline).toMatch(/^5 of 40/);
    expect(container.querySelectorAll('[data-release-state="ready"]')).toHaveLength(1);
    expect(container.textContent).toContain("3,600,000");
  });

  it("counts behind-the-tip nodes over the nodes whose height could be compared", () => {
    const { container } = render(<UpgradePage releases={releases} />);
    // Fixture: three nodes far behind, two that declared no height.
    expect(container.textContent).toContain("of 38 · over 10 blocks at last answer");
  });

  it("says when the daily record is too short to draw a line, rather than drawing one point", () => {
    const { container } = render(
      <UpgradePage releases={{ ...releases, history: releases.history.slice(-1) }} />,
    );
    expect(container.textContent).toMatch(/Recording since \d{4}-\d{2}-\d{2}/);
    expect(container.querySelector("svg[role='img']")).toBeNull();
  });
});
