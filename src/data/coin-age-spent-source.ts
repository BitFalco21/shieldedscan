import {
  WOKEN_BAND_KEYS,
  type OldCoinsSpent,
  type WokenBandKey,
  type WokenPoint,
  type WokenSums,
} from "@/domain/awakenings";
import { apiRequest, type ApiRequestConfig } from "./api-request";
import { flowsQuery } from "./exchange-flows-source";

/**
 * `/v1/analytics/coin-age/spent`, read for `/revived-supply`. The public shape is mapped onto domain
 * types here and nowhere else; anything unrecognised is version skew and fails loudly rather than
 * rendering a blank cell.
 */

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function zatOf(v: unknown, what: string): number {
  if (!isRecord(v) || typeof v.zat !== "number" || !Number.isSafeInteger(v.zat)) {
    throw new Error(`old coins spent: ${what} is not an amount`);
  }
  return v.zat;
}

function countOf(v: unknown, what: string): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v)) {
    throw new Error(`old coins spent: ${what} is not a count`);
  }
  return v;
}

function dayOf(v: unknown, what: string): string {
  if (typeof v !== "string" || !DAY_RE.test(v))
    throw new Error(`old coins spent: ${what} is not a day`);
  return v;
}

/** The four bands, in order and all present: a band this build does not know is version skew. */
function sumsOf(v: unknown, what: string): WokenSums {
  if (!isRecord(v) || !Array.isArray(v.bands) || v.bands.length !== WOKEN_BAND_KEYS.length) {
    throw new Error(`old coins spent: ${what} has no bands`);
  }
  const bands = v.bands.map((b, i) => {
    if (!isRecord(b) || b.key !== WOKEN_BAND_KEYS[i]) {
      throw new Error(`old coins spent: ${what} band ${i}`);
    }
    return {
      key: b.key as WokenBandKey,
      valueZat: zatOf(b.value, `${what} band ${i}`),
      outputs: countOf(b.outputs, `${what} band ${i} outputs`),
    };
  });
  return {
    valueZat: zatOf(v.value, what),
    outputs: countOf(v.outputs, `${what} outputs`),
    bands,
  };
}

export function parseCoinAgeSpent(
  body: unknown,
  asked: { from: string | null; to: string | null; interval: "day" | "month" },
  windowDays: number | null,
): OldCoinsSpent {
  if (!isRecord(body) || !isRecord(body.query) || !isRecord(body.data)) {
    throw new Error("old coins spent: unrecognised shape");
  }
  // The echo: an API that ignored `from` answers all of history under a window's label.
  if (
    (body.query.from ?? null) !== asked.from ||
    (body.query.to ?? null) !== asked.to ||
    body.query.interval !== asked.interval
  ) {
    throw new Error("old coins spent: the API answered a different window");
  }
  const data = body.data;
  if (!Array.isArray(data.points)) throw new Error("old coins spent: unrecognised data");
  // Only an explicit null means no day is counted: anything else malformed is version skew.
  let counted: OldCoinsSpent["counted"] = null;
  if (data.counted !== null) {
    if (!isRecord(data.counted)) throw new Error("old coins spent: counted");
    counted = {
      from: dayOf(data.counted.from, "counted.from"),
      to: dayOf(data.counted.to, "counted.to"),
    };
  }
  const old = data.unspentOverOneYear;
  let unspentOverOneYear: OldCoinsSpent["unspentOverOneYear"] = null;
  if (old !== null) {
    if (
      !isRecord(old) ||
      !isRecord(old.share) ||
      !Array.isArray(old.bands) ||
      old.bands.length !== WOKEN_BAND_KEYS.length
    ) {
      throw new Error("old coins spent: unspentOverOneYear");
    }
    unspentOverOneYear = {
      asOf: dayOf(old.asOf, "unspentOverOneYear.asOf"),
      height: countOf(old.height, "unspentOverOneYear.height"),
      valueZat: zatOf(old.value, "unspentOverOneYear"),
      totalZat: countOf(old.share.denominator, "unspentOverOneYear.share"),
      bands: old.bands.map((b, i) => {
        if (!isRecord(b) || b.key !== WOKEN_BAND_KEYS[i]) {
          throw new Error(`old coins spent: unspentOverOneYear band ${i}`);
        }
        return { key: b.key as WokenBandKey, valueZat: zatOf(b.value, `unspent band ${i}`) };
      }),
    };
  }
  const notes =
    isRecord(body.coverage) && Array.isArray(body.coverage.notes)
      ? body.coverage.notes.filter((n): n is string => typeof n === "string")
      : [];
  return {
    windowDays,
    interval: asked.interval,
    counted,
    totals: data.totals === null ? null : sumsOf(data.totals, "totals"),
    points: data.points.map((p, i): WokenPoint => {
      if (!isRecord(p)) throw new Error(`old coins spent: point ${i}`);
      return {
        periodStart: dayOf(p.periodStart, `point ${i}`),
        ...(p.from === undefined ? {} : { from: dayOf(p.from, `point ${i} from`) }),
        ...(p.through === undefined ? {} : { through: dayOf(p.through, `point ${i} through`) }),
        ...sumsOf(p, `point ${i}`),
      };
    }),
    unspentOverOneYear,
    notes,
  };
}

/**
 * One minute per warm instance and per query: the route is `force-no-store`, so without it every
 * view would read the keyless /v1 surface. A failure is never stored.
 */
const MEMO_MS = 60_000;
const memo = new Map<string, { at: number; value: Promise<OldCoinsSpent> }>();

/** Test seam: the memo is module state. */
export function resetCoinAgeSpentMemo(): void {
  memo.clear();
}

export function createCoinAgeSpentSource(config: ApiRequestConfig) {
  return {
    getOldCoinsSpent(windowDays: number | null): Promise<OldCoinsSpent> {
      const asked = flowsQuery(windowDays, Math.floor(Date.now() / 1000));
      const q = new URLSearchParams();
      if (asked.from !== null) q.set("from", asked.from);
      if (asked.to !== null) q.set("to", asked.to);
      q.set("interval", asked.interval);
      const key = q.toString();
      const hit = memo.get(key);
      if (hit && Date.now() - hit.at < MEMO_MS) return hit.value;
      const value = (async () => {
        const res = await apiRequest(config, `/v1/analytics/coin-age/spent?${key}`, 60);
        // ` for ` keeps a 5xx classified as transient, so the page says "unavailable" and stays up.
        if (!res.ok) throw new Error(`chain API returned ${res.status} for old coins spent`);
        return parseCoinAgeSpent(await res.json(), asked, windowDays);
      })();
      memo.set(key, { at: Date.now(), value });
      value.catch(() => {
        if (memo.get(key)?.value === value) memo.delete(key);
      });
      return value;
    },
  };
}
