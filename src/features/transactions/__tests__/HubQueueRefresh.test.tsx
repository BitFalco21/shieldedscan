import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HUB_REFRESH_MAX, HUB_REFRESH_MS, HubQueueRefresh } from "../HubQueueRefresh";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

let hidden = false;

beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockClear();
  hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("HubQueueRefresh", () => {
  it("re-renders the page every 15 seconds, and says so", () => {
    render(<HubQueueRefresh />);
    expect(screen.getByText("This page checks again every 15 seconds.")).toBeTruthy();
    act(() => vi.advanceTimersByTime(HUB_REFRESH_MS * 3));
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it("asks nothing while the tab is hidden", () => {
    hidden = true;
    render(<HubQueueRefresh />);
    act(() => vi.advanceTimersByTime(HUB_REFRESH_MS * 4));
    expect(refresh).not.toHaveBeenCalled();
  });

  it("stops after an hour and tells the reader to reload", () => {
    render(<HubQueueRefresh />);
    act(() => vi.advanceTimersByTime(HUB_REFRESH_MS * (HUB_REFRESH_MAX + 10)));
    expect(refresh).toHaveBeenCalledTimes(HUB_REFRESH_MAX);
    expect(screen.getByText("Stopped checking. Reload to check again.")).toBeTruthy();
  });
});
