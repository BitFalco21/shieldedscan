import { describe, expect, it } from "vitest";
import {
  IRONWOOD_ACTIVATION,
  QUANTUM_EXPOSURES,
  QUANTUM_ROADMAP,
  QUANTUM_SOURCE_HOSTS,
  QUANTUM_STAGES,
} from "@/domain";

const onAllowedHost = (href: string) => QUANTUM_SOURCE_HOSTS.some((host) => href.startsWith(host));

describe("the quantum roadmap", () => {
  it("has six steps, and only the first is live", () => {
    expect(QUANTUM_ROADMAP).toHaveLength(6);
    expect(QUANTUM_ROADMAP.map((s) => s.status)).toEqual([
      "live",
      "research",
      "research",
      "research",
      "proposed",
      "research",
    ]);
    // The page's header note says nothing past the first row is scheduled: only a live step may
    // be at mainnet, and every other step's `when` says it is not scheduled or has no date.
    for (const step of QUANTUM_ROADMAP.slice(1)) {
      expect(step.stage).not.toBe("mainnet");
      expect(step.when, step.id).toMatch(/not scheduled|No date|no draft|possible upgrade/);
    }
    expect(QUANTUM_ROADMAP[0]!.stage).toBe("mainnet");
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
    for (const name of ["Daira", "Hopwood", "Grigg", "str4d", "Bowe", "ValarDragon", "daira"]) {
      expect(text).not.toMatch(new RegExp(`\\b${name}\\b`));
    }
    const who = Object.fromEntries(QUANTUM_ROADMAP.map((s) => [s.id, s.who]));
    expect(who["ironwood-recoverable-notes"]).toBe("ZIP 2005's authors");
    expect(who["transparent-recovery"]).toBe("ZIP 2007's author");
  });

  it("says no ZIP has been submitted, not that none exists, where a team drafts its own", () => {
    for (const id of ["bonsai-transparent-signatures", "tachyon-ml-kem"]) {
      const when = QUANTUM_ROADMAP.find((s) => s.id === id)!.when;
      expect(when, id).toMatch(/no ZIP submitted$/);
    }
    expect(JSON.stringify(QUANTUM_ROADMAP)).not.toMatch(/no ZIP(?! submitted)/);
  });

  it("never calls Zcash quantum-secure or a recovery protocol built", () => {
    const text = JSON.stringify([QUANTUM_ROADMAP, QUANTUM_EXPOSURES]);
    expect(text).not.toMatch(/is quantum-secure|quantum-proof|recovery protocol is live/i);
    expect(QUANTUM_ROADMAP[0]!.what).toMatch(/Recovery itself is not built/);
  });
});
