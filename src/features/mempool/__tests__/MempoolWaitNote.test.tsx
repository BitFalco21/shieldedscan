import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MempoolWaitNote } from "../MempoolWaitNote";

const line = { days: 7, medianSeconds: 33, p90Seconds: 1_080 };
// A figure and its unit are joined by a non-breaking space.
const text = () => screen.getByText(/Half of transactions/).textContent?.replaceAll("\u00a0", " ");

describe("MempoolWaitNote", () => {
  it("states the week, and the fee comparison only where the window supports it", () => {
    const { unmount } = render(<MempoolWaitNote line={{ ...line, noFaster: true }} />);
    expect(text()).toBe(
      "Half of transactions were mined within 33 s, 9 in 10 within 1,080 s (last 7 days). " +
        "Paying 5,000+ zats per action was no faster than paying 1,000–4,999. Get this data",
    );
    unmount();
    render(<MempoolWaitNote line={{ ...line, noFaster: false }} />);
    expect(text()).toBe(
      "Half of transactions were mined within 33 s, 9 in 10 within 1,080 s (last 7 days). Get this data",
    );
  });

  it("links the endpoint's own reference", () => {
    render(<MempoolWaitNote line={{ ...line, noFaster: false }} />);
    expect(screen.getByRole("link", { name: "Get this data" }).getAttribute("href")).toBe(
      "/api-docs#mempool-waits",
    );
  });
});
