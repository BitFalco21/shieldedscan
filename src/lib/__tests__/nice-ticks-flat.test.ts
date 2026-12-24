import { expect, it } from "vitest";
import { niceAxis } from "../nice-ticks";

it("draws a range no double can count through as a flat series, never looping", () => {
  const axis = niceAxis(1000, 1000.0000000000001);
  expect(axis.min).toBe(0);
  expect(axis.max).toBeGreaterThanOrEqual(1000);
  expect(axis.ticks.length).toBeLessThanOrEqual(6);
});

it("draws values too small to step through as zero", () => {
  for (const hi of [5e-324, 1e-320]) expect(niceAxis(0, hi).ticks.length).toBeGreaterThan(1);
});
