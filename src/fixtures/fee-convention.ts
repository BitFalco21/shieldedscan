import type {
  FeeConventionCounts,
  FeeConventionPoint,
  FeeConventionSeries,
} from "@/domain/fee-convention";
import { TIP_TIME } from "./ids";

/**
 * Fees against ZIP 317's convention over the fixture chain: every month from launch and the
 * trailing complete days before the tip. A flat 10,000-zatoshi default paid exactly the convention
 * for a two-action transaction long before ZIP 317, so early transparent shares sit high, dip as
 * wallets wrote larger transactions, and climb again once the rule was adopted. One month in 2017
 * holds only unmeasured transactions, so the chart's gap is exercised.
 */

const DAY = 86_400;
const SERIES_DAYS = 366;
const GENESIS_MONTH = Date.UTC(2016, 9, 1) / 1000;
const GAP_MONTH = Date.UTC(2017, 5, 1) / 1000;

/** A deterministic wobble in [-1, 1], so the fixture has texture without randomness. */
const wobble = (i: number, k: number) =>
  Math.sin(i * 1.7 + k * 2.3) * 0.5 + Math.sin(i * 0.31) * 0.5;

function counts(total: number, atShare: number, aboveShare: number, unmeasured: number) {
  const at = Math.round(total * atShare);
  const above = Math.round(total * aboveShare);
  return {
    atConvention: at,
    aboveConvention: above,
    belowConvention: Math.max(0, total - at - above),
    unmeasured,
  } satisfies FeeConventionCounts;
}

/** `t` runs 0 at launch to 1 at the tip. */
function point(timestamp: number, t: number, i: number, scale: number): FeeConventionPoint {
  if (timestamp === GAP_MONTH) {
    const none = (n: number) => ({
      atConvention: 0,
      belowConvention: 0,
      aboveConvention: 0,
      unmeasured: n,
    });
    return { timestamp, transparent: none(900), mixed: none(120), shielded: none(15) };
  }
  // A dip mid-history, then adoption after ZIP 317.
  const adoption =
    t < 0.7 ? 0.62 - 0.25 * Math.sin(Math.PI * (t / 0.7)) : 0.55 + (0.4 * (t - 0.7)) / 0.3;
  const kinds = { transparent: 0, mixed: 0.08, shielded: 0.12 };
  const build = (key: keyof typeof kinds, total: number, k: number): FeeConventionCounts => {
    const at = Math.min(0.97, Math.max(0.05, adoption + kinds[key] + 0.04 * wobble(i, k)));
    return counts(
      Math.round(total * scale),
      at,
      0.06 + 0.02 * wobble(i, k + 3),
      Math.round(3 * scale),
    );
  };
  return {
    timestamp,
    transparent: build("transparent", 40_000 + 20_000 * t, 1),
    mixed: build("mixed", 3_000 + 9_000 * t, 2),
    shielded: build("shielded", 200 + 4_000 * t, 3),
  };
}

export function getFeeConvention(): FeeConventionSeries {
  const tipDay = Math.floor(TIP_TIME / DAY) * DAY;
  const span = tipDay - GENESIS_MONTH;
  const months: FeeConventionPoint[] = [];
  for (let i = 0; ; i += 1) {
    const d = new Date(GENESIS_MONTH * 1000);
    const ts = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + i, 1) / 1000;
    if (ts > tipDay) break;
    months.push(point(ts, (ts - GENESIS_MONTH) / span, i, 1));
  }
  const days: FeeConventionPoint[] = [];
  for (let n = SERIES_DAYS; n >= 1; n -= 1) {
    const ts = tipDay - n * DAY;
    days.push(point(ts, (ts - GENESIS_MONTH) / span, n, 1 / 30));
  }
  return { months, days };
}
