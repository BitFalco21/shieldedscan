import { fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UsdThenNow } from "../UsdThenNow";

const BASIS = "ZEC price on 3 Mar 2025";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("UsdThenNow", () => {
  it("renders the old figure on the server, with no control and only a marker for its room", () => {
    const html = renderToStaticMarkup(
      <UsdThenNow
        className="text-xs"
        then="≈ $1.23"
        now="≈ $9.87"
        thenBasis={BASIS}
        subject="fee"
      />,
    );
    // The marker reserves room only where scripting runs (components.css); its text is the same.
    expect(html).toBe('<span class="text-xs" data-usd-chip="then">≈ $1.23</span>');
    expect(html).not.toContain("<button");
  });

  it("marks nothing where no chip will come", () => {
    const html = renderToStaticMarkup(
      <UsdThenNow
        className="text-xs"
        then="≈ $1.23"
        now="≈ $1.23"
        thenBasis={BASIS}
        subject="fee"
      />,
    );
    expect(html).toBe('<span class="text-xs">≈ $1.23</span>');
  });

  it("keeps prose punctuation in the same markup the sentence always had", () => {
    const html = renderToStaticMarkup(
      <UsdThenNow
        className="text-xs"
        around={["(", ")"]}
        then="≈ $1.23"
        now="≈ $9.87"
        thenBasis={BASIS}
        subject="fee"
      />,
    );
    expect(html).toBe('<span class="text-xs" data-usd-chip="then">(<span>≈ $1.23</span>)</span>');
  });

  it("shows then by default and flips to now and back", () => {
    render(<UsdThenNow then="≈ $1.23" now="≈ $9.87" thenBasis={BASIS} subject="fee" />);
    const chip = screen.getByRole("button");
    // Hydrated: the room marker gives way to the chip itself.
    expect(chip.parentElement!.hasAttribute("data-usd-chip")).toBe(false);
    expect(chip.getAttribute("aria-pressed")).toBe("false");
    expect(chip.textContent).toBe("then");
    expect(chip.getAttribute("title")).toBe(BASIS);
    expect(chip.getAttribute("aria-label")).toContain(BASIS);
    expect(screen.getByText("≈ $1.23")).toBeTruthy();

    fireEvent.click(chip);
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    expect(chip.textContent).toBe("now");
    expect(chip.getAttribute("title")).toBe("today's value of this amount");
    expect(screen.getByText("≈ $9.87")).toBeTruthy();
    expect(screen.queryByText("≈ $1.23")).toBeNull();

    fireEvent.click(chip);
    expect(screen.getByText("≈ $1.23")).toBeTruthy();
  });

  it("uses the venue's words for a swap figure", () => {
    render(
      <UsdThenNow
        then="≈ $5.00"
        now="≈ $7.00"
        thenWord="at swap"
        thenBasis="the venue's figure at the swap"
        subject="Zcash leg"
      />,
    );
    expect(screen.getByRole("button").textContent).toBe("at swap");
  });

  it("flips one value without touching another", () => {
    render(
      <>
        <UsdThenNow then="≈ $1.00" now="≈ $2.00" thenBasis={BASIS} subject="fee" />
        <UsdThenNow then="≈ $3.00" now="≈ $4.00" thenBasis={BASIS} subject="fee" />
      </>,
    );
    fireEvent.click(screen.getAllByRole("button")[0]!);
    expect(screen.getByText("≈ $2.00")).toBeTruthy();
    expect(screen.getByText("≈ $3.00")).toBeTruthy();
  });

  it("offers no chip when flipping would change nothing or there is no price today", () => {
    const { rerender } = render(
      <UsdThenNow then="≈ $1.23" now="≈ $1.23" thenBasis={BASIS} subject="fee" />,
    );
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<UsdThenNow then="≈ $1.23" now={null} thenBasis={BASIS} subject="fee" />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("≈ $1.23")).toBeTruthy();
  });

  it("stores nothing", () => {
    const local = vi.spyOn(Storage.prototype, "setItem");
    const cookie = vi.spyOn(document, "cookie", "set");
    const before = window.location.href;
    render(<UsdThenNow then="≈ $1.23" now="≈ $9.87" thenBasis={BASIS} subject="fee" />);
    fireEvent.click(screen.getByRole("button"));
    expect(local).not.toHaveBeenCalled();
    expect(cookie).not.toHaveBeenCalled();
    expect(window.location.href).toBe(before);
  });
});
