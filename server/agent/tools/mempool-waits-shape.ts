import { formatCount, formatSharePct } from "@/lib/format";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Every share in the tree gains a `text` to quote, from its own terms. */
function withShareTexts(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(withShareTexts);
  if (!isObj(v)) return v;
  if (typeof v.numerator === "number" && typeof v.denominator === "number" && v.denominator > 0) {
    const pct = formatSharePct((v.numerator / v.denominator) * 100);
    return { ...v, text: `${pct} of ${formatCount(v.denominator)}` };
  }
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withShareTexts(x)]));
}

/**
 * The mempool-waits payload as the model reads it: shares ready to quote, the endpoint's `basis`
 * dropped (the note beside it says what matters of it), and the periods only when asked for.
 */
export function compactMempoolWaits(payload: unknown, grouped: boolean): unknown {
  if (!isObj(payload) || !isObj(payload.data)) return payload;
  const { basis: _basis, ...rest } = payload;
  const { points, ...data } = payload.data;
  return withShareTexts({ ...rest, data: grouped ? { ...data, points } : data });
}
