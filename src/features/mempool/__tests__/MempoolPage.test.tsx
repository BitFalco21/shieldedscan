import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MempoolPage } from "../MempoolPage";

const stats = {
  pendingCount: 1,
  totalSizeBytes: 1,
  medianFeeZat: null,
  medianFeeRateZatPerByte: null,
  composition: null,
};
const props = { entries: [], waitLine: null, now: 0, page: 1, totalPages: 1 };

describe("an empty mempool list", () => {
  it("says everything is mined only when nothing is pending", () => {
    render(<MempoolPage {...props} stats={{ ...stats, pendingCount: 0 }} />);
    expect(screen.getByText(/every broadcast transaction has been mined/)).toBeTruthy();
  });

  it("says a pending transaction was left out, never that it was mined", () => {
    render(<MempoolPage {...props} stats={stats} tooWide={1} />);
    expect(screen.queryByText(/has been mined/)).toBeNull();
    expect(screen.getByText(/1 pending transaction is not listed/)).toBeTruthy();
  });
});
