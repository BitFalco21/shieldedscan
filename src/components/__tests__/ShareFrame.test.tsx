import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { ShareFrame } from "../ShareFrame";

it("keeps every date on one line, and takes no other word for a month", () => {
  const { container } = render(
    <ShareFrame
      title="t"
      sub="daily · 19 November 2026 to Jan 2027"
      note="Block 3,590,000. Read 2027-01-02 18:57 UTC."
      page="p"
    >
      x
    </ShareFrame>,
  );
  const whole = [...container.querySelectorAll(".whitespace-nowrap")].map((e) => e.textContent);
  expect(whole).toEqual(["19 November 2026", "Jan 2027", "2027-01-02 18:57 UTC"]);
});
