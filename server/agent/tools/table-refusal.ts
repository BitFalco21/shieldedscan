import type { ToolResult } from "./types";

/** A table the tool will not show, said so it can be passed on or the call corrected. */

export type TableRefusalReason =
  /** An unknown argument, a value outside its list, or one this table does not take. */
  | "bad-parameter"
  /** Before launch, in the future, or empty. */
  | "window"
  /** Read, and nothing is there. */
  | "no-data"
  /** A source could not be read, or did not answer what was asked. */
  | "unavailable"
  /** The answer already carries the most tables one answer may. */
  | "table-limit";

export interface TableRefusal {
  reason: TableRefusalReason;
  message: string;
  /** Arguments that work instead. */
  closest?: Record<string, unknown>;
}

export const isTableRefusal = (v: object): v is TableRefusal => "reason" in v && "message" in v;

export function tableRefusalResult(r: TableRefusal): ToolResult {
  const lines = [
    r.message,
    ...(r.closest === undefined ? [] : [`closest: make_table ${JSON.stringify(r.closest)}`]),
    "No table was shown: never describe one, and give no figure that was not returned.",
  ];
  return {
    content: `<refusal source="table" reason="${r.reason}">\n${lines.join("\n")}\n</refusal>`,
    endpoints: [],
  };
}
