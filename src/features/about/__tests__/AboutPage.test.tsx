import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AboutPage } from "../AboutPage";

describe("AboutPage", () => {
  it("says whose the cookies are, and claims no reader's lookups reach nobody else", () => {
    const { container } = render(<AboutPage />);
    const text = (container.textContent ?? "").replace(/\s+/g, " ");
    expect(text).toMatch(/no cookies of our own/);
    expect(text).toMatch(/Cloudflare[^.]*does set cookies/);
    // Every page request passes through Cloudflare, with the address of the page.
    expect(text).not.toMatch(/no third party (?:learns|is asked)/);
    expect(text).not.toMatch(/No cookies, no analytics script/);
  });
});
