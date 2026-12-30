import { describe, expect, it } from "vitest";
import { ModelAllowance } from "../model-allowance";

const DAILY = 100_000_000;
const NOW = 1_800_000_000_000;

describe("ModelAllowance", () => {
  it("rests a dearer model alone once its share is spent, and says for how long", () => {
    const allowance = new ModelAllowance(DAILY);
    expect(allowance.waitSeconds("kimi", NOW)).toBe(0);
    allowance.record("kimi", NOW, 5_000_000);
    const wait = allowance.waitSeconds("kimi", NOW);
    expect(wait).toBeGreaterThan(0);
    expect(allowance.waitSeconds("kimi", NOW + wait * 1000)).toBe(0);
    expect(allowance.waitSeconds("glm", NOW)).toBe(0);
  });

  it("never rests the default model: the whole budget holds it", () => {
    const allowance = new ModelAllowance(DAILY);
    allowance.record("deepseek", NOW, DAILY * 10);
    expect(allowance.waitSeconds("deepseek", NOW)).toBe(0);
  });

  it("refills to its share and no further", () => {
    const allowance = new ModelAllowance(DAILY);
    allowance.record("glm", NOW, 1);
    const nextWeek = NOW + 7 * 86_400_000;
    allowance.record("glm", nextWeek, 10_000_000);
    expect(allowance.waitSeconds("glm", nextWeek)).toBeGreaterThan(0);
  });

  it("still lets a small deployment's budget start a turn", () => {
    const allowance = new ModelAllowance(500_000);
    expect(allowance.waitSeconds("kimi", NOW)).toBe(0);
  });
});
