type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** The kinds `/v1/analytics/fees` splits by, under the names the tool takes. */
export const FEES_KINDS = {
  transparent: "transparent",
  mixed: "mixed",
  shielded: "fullyShielded",
} as const;
export type FeesKind = keyof typeof FEES_KINDS;

/** One kind's percentiles as `…Zat` fields, which gain a formatted ZEC beside them. */
function flat(v: unknown): unknown {
  if (!isObj(v)) return null;
  const zat = (key: string) => (isObj(v[key]) ? v[key].zat : null);
  return { medianZat: zat("median"), p25Zat: zat("p25"), p75Zat: zat("p75"), txs: v.txs };
}

/**
 * The fees payload as the model reads it: the periods asked for, one short row per kind. What the
 * endpoint says of now (`trailing`, `last24h`) is dropped, because beside a past period it reads as
 * that period's figure, and a year of days at full width would not fit an answer.
 */
export function compactFees(payload: unknown, kind: FeesKind | null): unknown {
  if (!isObj(payload) || !isObj(payload.data) || !Array.isArray(payload.data.points)) {
    return payload;
  }
  const { basis: _basis, unknowns: _unknowns, ...rest } = payload;
  const kinds = kind === null ? Object.values(FEES_KINDS) : [FEES_KINDS[kind]];
  return {
    ...rest,
    data: {
      interval: payload.data.interval,
      points: payload.data.points.filter(isObj).map((p) => {
        const byKind = isObj(p.byKind) ? p.byKind : {};
        return {
          periodStart: p.periodStart,
          ...Object.fromEntries(kinds.map((k) => [k, flat(byKind[k])])),
        };
      }),
    },
  };
}

/** Why a fees payload holds no answer, or null: no stored period is not a period without fees. */
export function feesWithoutPeriods(payload: unknown): string | null {
  if (isObj(payload) && isObj(payload.data) && Array.isArray(payload.data.points)) {
    if (payload.data.points.length > 0) return null;
  }
  return "NO FEE FIGURES ARE STORED FOR THAT WINDOW: it holds no period this explorer has computed. Say so and give no number; do not say that nothing was paid.";
}
