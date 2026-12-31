import {
  DAY_MS,
  utcDayFromMs,
  type ExchangeId,
  type MiningPoolId,
  type ShownTable,
  type TableKind,
  type TableOrder,
  type TableRange,
  type TableRequest,
} from "@/domain";
import type { LargestMeasure } from "@/domain/day-facts";
import { TABLE_RANGE_DAYS } from "../tools/table-args";

/**
 * Whether the table an answer carries is the one the question asked for. Only what the wording
 * settles is stated by a case: a question that names no order accepts either.
 */

export interface TableExpectation {
  table: TableKind;
  /** The windows that answer it. Omitted when the question names none: any that runs to today. */
  windows?: readonly (TableRange | "this-month" | { from: string; to: string | null })[];
  sort?: readonly string[];
  order?: readonly TableOrder[];
  by?: readonly LargestMeasure[];
  /** Exactly these, in any order; omitted accepts only the whole table. */
  only?: readonly (ExchangeId | MiningPoolId)[];
  rows?: number;
}

/** What is wrong with the tables shown, or null when the one table asked for is there alone. */
export function tableProblem(
  want: TableExpectation,
  shown: readonly ShownTable[],
  nowMs: number,
): string | null {
  if (shown.length === 0) return "showed no table";
  if (shown.length > 1) return `showed ${shown.length} tables: ${shown.map((t) => t.kind)}`;
  const r = shown[0]!.request;
  const wrong = [
    ...(r.table === want.table ? requestProblems(want, r, nowMs) : [`table ${r.table}`]),
  ];
  return wrong.length === 0 ? null : `wrong table: ${wrong.join("; ")}`;
}

function requestProblems(want: TableExpectation, r: TableRequest, nowMs: number): string[] {
  const wrong: string[] = [];
  const windowOk =
    want.windows === undefined ? r.to === null : want.windows.some((w) => covers(w, r, nowMs));
  if (!windowOk) wrong.push(`window ${r.range ?? `${r.from} to ${r.to ?? "today"}`}`);
  if (r.table === "largest-transactions") {
    if (want.by !== undefined && !want.by.includes(r.by)) wrong.push(`by ${r.by}`);
    if (want.rows !== undefined && want.rows !== r.rows) wrong.push(`${r.rows} rows`);
    return wrong;
  }
  if (want.sort !== undefined && !want.sort.includes(r.sort)) wrong.push(`sort ${r.sort}`);
  if (want.order !== undefined && !want.order.includes(r.order)) wrong.push(`order ${r.order}`);
  const only = [...(r.only ?? [])].sort().join();
  if (only !== [...(want.only ?? [])].sort().join()) wrong.push(`only ${only || "nothing"}`);
  return wrong;
}

function covers(
  want: TableRange | "this-month" | { from: string; to: string | null },
  r: TableRequest,
  nowMs: number,
): boolean {
  const today = utcDayFromMs(nowMs);
  if (typeof want === "object") {
    // An end still to come is today, so far, until it passes.
    const running = want.to !== null && want.to > today;
    return r.from === want.from && (r.to === want.to || (running && r.to === null));
  }
  if (want === "this-month") return r.from === `${today.slice(0, 7)}-01` && r.to === null;
  if (r.range === want) return true;
  if (want === "all" || r.from === null) return false;
  // The same length spelled as days, or as calendar months, ending today or yesterday.
  const ago = (Date.parse(today) - Date.parse(r.from)) / DAY_MS;
  const days = TABLE_RANGE_DAYS[want];
  return ago >= days - 1 && ago <= days + MONTH_SLACK[want] && (r.to === null || r.to === today);
}

/** How many days longer than the range its calendar months can be. */
const MONTH_SLACK = { "7d": 0, "30d": 1, "90d": 3, "1y": 1 } as const;
