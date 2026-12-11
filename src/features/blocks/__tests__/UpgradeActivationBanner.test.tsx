import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { UpgradeActivationBanner } from "../UpgradeActivationBanner";

const upgrade = { name: "NU5", summary: "The Orchard shielded pool." };

describe("UpgradeActivationBanner", () => {
  it("is a region named by its heading, stating the upgrade and what it introduced", () => {
    render(
      <UpgradeActivationBanner
        upgrade={upgrade}
        links={[{ label: "shielded pools", href: "/shielded" }]}
      />,
    );
    const region = screen.getByRole("region", { name: "NU5 activated at this block" });
    expect(
      within(region).getByRole("heading", { level: 2, name: "NU5 activated at this block" }),
    ).toBeDefined();
    expect(within(region).getByText("The Orchard shielded pool.")).toBeDefined();
    const link = within(region).getByRole("link", { name: /shielded pools/ });
    expect(link.getAttribute("href")).toBe("/shielded");
  });

  it("draws no link row when there is nowhere to go", () => {
    render(<UpgradeActivationBanner upgrade={upgrade} links={[]} />);
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("carries no glow and none of the reserved amber or warn tokens", () => {
    const { container } = render(<UpgradeActivationBanner upgrade={upgrade} links={[]} />);
    // `.panel` carries the panel bloom, so the banner draws its own border instead.
    const classes = [...container.querySelectorAll("[class]")].flatMap((el) => [...el.classList]);
    expect(classes).not.toContain("panel");
    expect(classes.filter((c) => /glow|shadow|amber|warn/.test(c))).toEqual([]);
  });
});
