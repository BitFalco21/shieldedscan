import { describe, expect, it } from "vitest";
import {
  IRONWOOD_ACTIVATION,
  QUANTUM_EXPOSURES,
  QUANTUM_ROADMAP,
  QUANTUM_SOURCE_HOSTS,
  QUANTUM_STAGES,
  NU8,
  quantumStepAt,
} from "@/domain";
import { formatCount } from "@/lib/format";

const onAllowedHost = (href: string) => QUANTUM_SOURCE_HOSTS.some((host) => href.startsWith(host));

describe("the quantum roadmap", () => {
  it("has six steps: the first and Bonsai live, the rest unscheduled", () => {
    expect(QUANTUM_ROADMAP).toHaveLength(6);
    expect(QUANTUM_ROADMAP.map((s) => s.status)).toEqual([
      "live",
      "research",
      "live",
      "research",
      "proposed",
      "research",
    ]);
    // The page's header note says only live and scheduled rows have a mainnet height: a live step
    // names the block it activated at, and every other step's `when` says it has none.
    for (const step of QUANTUM_ROADMAP) {
      if (step.status === "live") {
        expect(step.stage, step.id).toBe("mainnet");
        expect(step.when, step.id).toMatch(/block [\d,]+/);
      } else {
        expect(step.stage, step.id).not.toBe("mainnet");
        expect(step.mainnetHeight, step.id).toBeUndefined();
        expect(step.when, step.id).toMatch(/not scheduled|No date|no draft|possible upgrade/);
      }
    }
    const bonsai = QUANTUM_ROADMAP.find((s) => s.id === "bonsai-transparent-signatures")!;
    expect(bonsai.when).toContain(formatCount(NU8.activationHeight.mainnet!));
  });

  /** A scheduled step is live once mainnet reaches its height, and not one block before. */
  it("turns a scheduled step live at its mainnet height", () => {
    const scheduled = {
      ...QUANTUM_ROADMAP[1]!,
      status: "scheduled" as const,
      stage: "testnet" as const,
      mainnetHeight: 4_000_000,
    };
    expect(quantumStepAt(scheduled, 3_999_999)).toEqual({ status: "scheduled", stage: "testnet" });
    expect(quantumStepAt(scheduled, 4_000_000)).toEqual({ status: "live", stage: "mainnet" });
    expect(quantumStepAt(scheduled, null)).toEqual({ status: "scheduled", stage: "testnet" });
    const research = QUANTUM_ROADMAP[1]!;
    expect(quantumStepAt(research, 9_999_999).status).toBe("research");
  });

  it("gives every step and exposure a source on an allowed host and the day it was read", () => {
    for (const item of [...QUANTUM_ROADMAP, ...QUANTUM_EXPOSURES]) {
      expect(item.sources.length, item.id).toBeGreaterThan(0);
      for (const source of item.sources) {
        expect(source.label.length, item.id).toBeGreaterThan(2);
        expect(onAllowedHost(source.href), `${item.id}: ${source.href}`).toBe(true);
        expect(new URL(source.href).protocol).toBe("https:");
      }
      expect(item.verifiedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(Date.parse(item.verifiedOn))).toBe(false);
    }
  });

  it("dates the live step with the activation the chart starts from", () => {
    expect(QUANTUM_ROADMAP[0]!.when).toBe(
      `NU6.3 · block ${IRONWOOD_ACTIVATION.height.toLocaleString("en-US")} · 28 Jul 2026`,
    );
    expect(IRONWOOD_ACTIVATION.day).toBe("2026-07-28");
  });

  it("refuses a lookalike host", () => {
    expect(onAllowedHost("https://zips.z.cash.evil.example/zip-2005")).toBe(false);
    expect(onAllowedHost("https://github.com/zcash-evil/zips")).toBe(false);
  });

  it("uses only the five stages, with unique ids", () => {
    const ids = [...QUANTUM_ROADMAP, ...QUANTUM_EXPOSURES].map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const step of QUANTUM_ROADMAP) expect(QUANTUM_STAGES).toContain(step.stage);
  });

  it("names no individual, as nowhere on this site does", () => {
    // The people the cited sources name — ZIP 2005's and ZIP 2007's authors, the draft-ZIP PR's
    // author, Tachyon's author — and the handles they post under. A step names a role or a team.
    const text = JSON.stringify([QUANTUM_ROADMAP, QUANTUM_EXPOSURES]);
    for (const name of [
      "Daira",
      "Hopwood",
      "Grigg",
      "str4d",
      "Bowe",
      "ValarDragon",
      "daira",
      "igor",
    ]) {
      expect(text).not.toMatch(new RegExp(`\\b${name}\\b`));
    }
    const who = Object.fromEntries(QUANTUM_ROADMAP.map((s) => [s.id, s.who]));
    expect(who["ironwood-recoverable-notes"]).toBe("ZIP 2005's authors");
    expect(who["transparent-recovery"]).toBe("ZIP 2007's author · Amber: Sapling Technologies");
  });

  it("says no ZIP has been submitted, not that none exists, where a team drafts its own", () => {
    const when = (id: string) => QUANTUM_ROADMAP.find((s) => s.id === id)!.when;
    expect(when("tachyon-ml-kem")).toMatch(/no ZIP submitted$/);
    // Bonsai's were submitted in December 2026. They are drafts, and the step says so.
    expect(when("bonsai-transparent-signatures")).toMatch(
      /ZIPs 273, 274, 280 and 333 are still drafts$/,
    );
    expect(JSON.stringify(QUANTUM_ROADMAP)).not.toMatch(/no ZIP(?! submitted)/);
  });

  it("never calls Zcash quantum-secure or a recovery protocol built", () => {
    const text = JSON.stringify([QUANTUM_ROADMAP, QUANTUM_EXPOSURES]);
    expect(text).not.toMatch(/is quantum-secure|quantum-proof|recovery protocol is live/i);
    expect(QUANTUM_ROADMAP[0]!.what).toMatch(/Recovery itself is not built/);
  });
});
