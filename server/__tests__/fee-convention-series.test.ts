import { describe, expect, it } from "vitest";
import { atConventionPct } from "@/domain/fee-convention";
import {
  toFeeConventionSeries,
  type FeeConventionCellRow,
  type FeeConventionStateRow,
} from "../fee-convention";

const DAY = 86_400;
const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000;

function cell(
  iso: string,
  kind: FeeConventionCellRow["kind"],
  bucket: FeeConventionCellRow["bucket"],
  txs: number,
): FeeConventionCellRow {
  return {
    day: day(iso),
    kind,
    direction: kind === "mixed" ? "shielding" : "",
    bucket,
    txs,
    logicalActions: 2 * txs,
    feeZat: 10_000 * txs,
    conventionZat: 10_000 * txs,
  };
}

const tables = (cells: FeeConventionCellRow[], states: FeeConventionStateRow[] = []) => ({
  cells,
  states,
  extremes: [],
});

describe("the chart's fee convention series", () => {
  const now = day("2026-12-09") + 3_600;

  it("folds the buckets into at, below and above, with unmeasured beside them", () => {
    const s = toFeeConventionSeries(
      tables([
        cell("2026-12-01", "transparent", "at-5000", 7),
        cell("2026-12-01", "transparent", "zero", 1),
        cell("2026-12-01", "transparent", "at-1000", 2),
        cell("2026-12-01", "transparent", "below-5000", 3),
        cell("2026-12-01", "transparent", "above-5000", 4),
        cell("2026-12-01", "transparent", "unmeasured", 5),
        cell("2026-12-01", "mixed", "at-5000", 1),
      ]),
      now,
    );
    const p = s.days[0]!;
    expect(p.transparent).toEqual({
      atConvention: 7,
      belowConvention: 6,
      aboveConvention: 4,
      unmeasured: 5,
    });
    expect(p.mixed.atConvention).toBe(1);
    expect(atConventionPct(p.shielded)).toBeNull();
  });

  it("sums a month's days and leaves today out of the daily series", () => {
    const s = toFeeConventionSeries(
      tables([
        cell("2026-11-30", "shielded", "at-5000", 2),
        cell("2026-12-08", "shielded", "at-5000", 3),
        cell("2026-12-09", "shielded", "at-5000", 4),
      ]),
      now,
    );
    expect(s.months.map((m) => [m.timestamp, m.shielded.atConvention])).toEqual([
      [day("2026-11-01"), 2],
      [day("2026-12-01"), 7],
    ]);
    expect(s.days.map((d) => d.timestamp)).toEqual([day("2026-11-30"), day("2026-12-08")]);
  });

  it("keeps the trailing 366 complete days and leaves a day with no row absent", () => {
    const s = toFeeConventionSeries(
      tables([
        cell("2025-12-07", "transparent", "at-5000", 1),
        cell("2025-12-08", "transparent", "at-5000", 1),
        cell("2025-12-10", "transparent", "at-5000", 1),
      ]),
      now,
    );
    expect(s.days.map((d) => d.timestamp)).toEqual([day("2025-12-08"), day("2025-12-10")]);
    expect(s.days[1]!.timestamp - s.days[0]!.timestamp).toBe(2 * DAY);
  });

  it("leaves out a past day last computed before it ended", () => {
    const state = (iso: string, computedAt: number): FeeConventionStateRow => ({
      day: day(iso),
      computedAt,
      definitionVersion: 1,
      txs: 1,
      unmodelled: 0,
      inconsistent: 0,
      pendingBytes: 0,
      crossCheckMismatches: 0,
      noFee: 0,
    });
    const s = toFeeConventionSeries(
      tables(
        [
          cell("2026-12-07", "shielded", "at-5000", 2),
          cell("2026-12-08", "shielded", "at-5000", 3),
        ],
        [
          state("2026-12-07", day("2026-12-08") + 60),
          state("2026-12-08", day("2026-12-08") + 3_600),
        ],
      ),
      now,
    );
    expect(s.days.map((d) => d.timestamp)).toEqual([day("2026-12-07")]);
    expect(s.months[0]!.shielded.atConvention).toBe(2);
    // The month says it is short a day rather than reading whole.
    expect(s.months[0]!.daysPending).toBe(1);
  });
});
