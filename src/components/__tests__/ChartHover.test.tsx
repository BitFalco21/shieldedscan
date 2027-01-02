import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChartHover } from "../ChartHover";

const WIDTH = 300;
const at = (clientX: number, pointerType: string) => ({ clientX, pointerType, pointerId: 1 });

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, WIDTH, 20),
  );
});

function chart(positions?: number[]) {
  render(
    <>
      <ChartHover
        labels={["first", "middle", "last"]}
        rows={[{ name: "n", values: ["1", "2", "3"] }]}
        {...(positions ? { positions } : {})}
      >
        <svg />
      </ChartHover>
      <p>elsewhere</p>
    </>,
  );
  return screen.getByRole("group");
}
const label = () => screen.queryByRole("status")?.firstElementChild?.textContent ?? null;

describe("ChartHover", () => {
  // The browser's own order for a tap: down, up, leave, then the focus it gives the chart.
  it.each(["touch", "pen"])("keeps what a %s tapped until a tap elsewhere", (pointerType) => {
    const group = chart();
    fireEvent.pointerDown(group, at(WIDTH, pointerType));
    fireEvent.pointerUp(group, at(WIDTH, pointerType));
    fireEvent.pointerLeave(group, at(WIDTH, pointerType));
    fireEvent.focus(group);
    expect(label()).toBe("last");
    fireEvent.pointerDown(screen.getByText("elsewhere"));
    expect(label()).toBeNull();
  });

  it.each(["mouse", "pen"])("closes when a %s that only hovered leaves", (pointerType) => {
    const group = chart();
    fireEvent.pointerMove(group, at(WIDTH, pointerType));
    expect(label()).toBe("last");
    fireEvent.pointerLeave(group, at(WIDTH, pointerType));
    expect(label()).toBeNull();
  });

  it("answers with the nearest of uneven positions", () => {
    const group = chart([0.1, 0.2, 0.9]);
    for (const [fraction, expected] of [
      [0, "first"],
      [0.16, "middle"],
      [0.5, "middle"],
      [0.6, "last"],
    ] as const) {
      fireEvent.pointerMove(group, at(WIDTH * fraction, "mouse"));
      expect(label(), `${fraction}`).toBe(expected);
    }
  });
});
