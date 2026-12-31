import { onlyTheOpenDayIsPartial, type LargestTx } from "@/domain/day-facts";
import { utcDayFromSeconds } from "@/domain/time";
import { apiRequest, type ApiRequestConfig } from "./api-request";

/**
 * `/v1/analytics/largest`, read for the cards on `/ai-agent`. The public shape is mapped here and
 * nowhere else; anything unrecognised is version skew and throws.
 */

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);

/** The ranking, or null while days of the window are still to be counted. */
export function parseLargest(
  body: unknown,
  from: string,
  limit: number,
  nowSec: number,
): LargestTx[] | null {
  if (!isRecord(body) || !isRecord(body.query) || !isRecord(body.data)) {
    throw new Error("largest transactions: unrecognised shape");
  }
  // The echo: an API that ignored `from` answers all of history under a window's label.
  if (body.query.from !== from || body.query.by !== "transparent") {
    throw new Error("largest transactions: the API answered a different question");
  }
  const notes = isRecord(body.coverage) ? body.coverage.notes : null;
  if (!Array.isArray(notes) || !notes.every((n) => typeof n === "string")) {
    throw new Error("largest transactions: no coverage");
  }
  if (!onlyTheOpenDayIsPartial(notes, nowSec)) return null;
  const rows = body.data.transactions;
  if (!Array.isArray(rows)) throw new Error("largest transactions: no rows");
  return rows.slice(0, limit).map((r, i) => {
    if (
      !isRecord(r) ||
      typeof r.txid !== "string" ||
      !isRecord(r.value) ||
      !isCount(r.value.zat) ||
      !isCount(r.timestamp)
    ) {
      throw new Error(`largest transactions: row ${i}`);
    }
    return { txid: r.txid, zat: r.value.zat, timestamp: r.timestamp };
  });
}

/** The first of the last `days` UTC days, today counted: how the agent's own window starts. */
export const largestFromDay = (days: number, nowSec: number): string =>
  utcDayFromSeconds(nowSec - (days - 1) * 86_400);

export function createLargestSource(config: ApiRequestConfig) {
  return {
    async getLargestTransactions(days: number, limit: number): Promise<LargestTx[] | null> {
      const nowSec = Math.floor(Date.now() / 1000);
      const from = largestFromDay(days, nowSec);
      const res = await apiRequest(
        config,
        `/v1/analytics/largest?by=transparent&from=${from}&limit=${limit}`,
        300,
      );
      // The wording `isTransientUpstream` reads: an outage is not logged as version skew.
      if (!res.ok) throw new Error(`chain API returned ${res.status} for largest transactions`);
      return parseLargest(await res.json(), from, limit, nowSec);
    },
  };
}
