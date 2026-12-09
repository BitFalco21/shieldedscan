import { formatCount, formatSharePct } from "@/lib/format";

const SHARES = [
  "atConvention",
  "belowConvention",
  "aboveConvention",
  "belowRelayFloor",
  "atZip2009",
] as const;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** A segment with a `text` on every share, computed from its own terms ("<0.1%" below the grain). */
function withTexts(seg: Obj, keep: readonly string[] | null): Obj {
  const out: Obj = {};
  for (const [k, v] of Object.entries(seg)) {
    if (keep !== null && !keep.includes(k)) continue;
    if (
      (SHARES as readonly string[]).includes(k) &&
      isObj(v) &&
      typeof v.numerator === "number" &&
      typeof v.denominator === "number" &&
      v.denominator > 0
    ) {
      const pct = formatSharePct((v.numerator / v.denominator) * 100);
      out[k] = { ...v, text: `${pct} of ${formatCount(v.denominator)} measured` };
    } else {
      out[k] = v;
    }
  }
  return out;
}

function segments(byKind: unknown, compact: boolean): unknown {
  if (!isObj(byKind)) return byKind;
  const keep = compact ? ["txs", "measured", "unmeasured", ...SHARES, "byDirection"] : null;
  return Object.fromEntries(
    Object.entries(byKind).map(([kind, seg]) => {
      if (!isObj(seg)) return [kind, seg];
      const s = withTexts(seg, keep);
      if (isObj(s.byDirection)) {
        s.byDirection = Object.fromEntries(
          Object.entries(s.byDirection).map(([d, x]) => [
            d,
            isObj(x)
              ? withTexts(x, compact ? ["txs", "measured", "unmeasured", "atConvention"] : null)
              : x,
          ]),
        );
      }
      return [kind, s];
    }),
  );
}

/**
 * The fee-convention payload as the model reads it: every share gains a `text` to quote. Ungrouped,
 * only the totals travel. Grouped, each point keeps its counts and shares and drops the bucket
 * detail, and a direction keeps only its share at the convention: every month of history for mixed
 * transactions would otherwise be several kilobytes a point, read twice a turn.
 */
export function compactFeeConvention(payload: unknown, grouped: boolean): unknown {
  if (!isObj(payload) || !isObj(payload.data)) return payload;
  const data: Obj = { ...payload.data };
  if (isObj(data.totals)) {
    data.totals = { ...data.totals, byKind: segments(data.totals.byKind, false) };
  }
  if (!grouped) delete data.points;
  else if (Array.isArray(data.points)) {
    data.points = data.points.map((pt) =>
      isObj(pt) ? { ...pt, byKind: segments(pt.byKind, true) } : pt,
    );
  }
  return { ...payload, data };
}
