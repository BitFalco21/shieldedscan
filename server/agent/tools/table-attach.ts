import {
  isOneOf,
  MAX_TABLES_PER_ANSWER,
  tableCaption,
  tableKey,
  tableSummary,
  tableTitle,
  TABLE_RANGES,
  type ShownTable,
  type TableRequest,
} from "@/domain";
import { LARGEST_MEASURES } from "@/domain/day-facts";
import { V1_LARGEST_PATH } from "../../v1/day-facts";
import { V1_EXCHANGE_RESERVES_PATH } from "../../v1/exchange-reserves";
import { V1_MINING_POOLS_PATH } from "../../v1/mining-pools";
import { changeDaysNote, tableFromBody } from "./table-tool";

/**
 * The table a lookup's own read holds, when it holds several rows. Which tool a question goes to is
 * the model's choice and wording did not settle it, so the table follows the read: the same body,
 * the same days and the same figures the model has.
 */
export function attachedTable(path: string, parsed: unknown, nowMs: number): ShownTable | null {
  const request = requestOf(path);
  if (request === null) return null;
  const table = tableFromBody(request, parsed, path, nowMs);
  return "reason" in table || table.rows.length < 2 ? null : table;
}

/** What `path` asked for, as a table request; null for one exchange, one row, or another route. */
function requestOf(path: string): TableRequest | null {
  const [base, search = ""] = path.split("?");
  const query = new URLSearchParams(search);
  const from = query.get("from");
  const to = query.get("to");
  const range = from === null && to === null ? "all" : null;
  if (base === V1_EXCHANGE_RESERVES_PATH) {
    if (query.has("exchange") || query.get("interval") !== "month") return null;
    return { table: "exchanges", range, from, to, sort: "held", order: "highest", only: null };
  }
  if (base === V1_MINING_POOLS_PATH) {
    const window = query.get("window") ?? "";
    if (!isOneOf(TABLE_RANGES, window)) return null;
    return {
      table: "mining-pools",
      range: window,
      from: null,
      to: null,
      sort: "blocks",
      order: "highest",
      only: null,
    };
  }
  if (base === V1_LARGEST_PATH) {
    const by = query.get("by") ?? "";
    const rows = Number(query.get("limit"));
    if (!isOneOf(LARGEST_MEASURES, by) || !Number.isInteger(rows) || rows < 2) return null;
    return { table: "largest-transactions", range, from, to, by, rows };
  }
  return null;
}

/** What the model is told beside the lookup's own data. */
export const attachedNote = (t: ShownTable): string =>
  `<note source="table">\nThe reader sees these rows as a table with your answer: ${tableTitle(t)}, ${tableCaption(t)}. ${tableSummary(t)} ${changeDaysNote(t)} Never repeat the rows as a table or a list: one to three sentences, opening with the finding itself, never with 'The table shows', then the caveat that matters. Call it 'the table', never above or below.\n</note>`;

/**
 * The tables an answer shows: those the model asked for, then those its lookups held, given one list
 * per round. One asked for stands for every read of its subject. A read whose days a later round read
 * again was a first try, so the later one stands; two reads of one round were asked for side by side.
 */
export function tablesToShow(
  asked: readonly ShownTable[],
  attached: readonly (readonly ShownTable[])[],
): ShownTable[] {
  const read = attached.flatMap((round, i) =>
    round.filter(
      (t) =>
        !asked.some((a) => subject(a) === subject(t)) &&
        !attached
          .slice(i + 1)
          .flat()
          .some((later) => subject(later) === subject(t) && overlap(later, t)),
    ),
  );
  const seen = new Set<string>();
  return [...asked, ...read]
    .filter((t) => !seen.has(tableKey(t)) && seen.add(tableKey(t)))
    .slice(0, MAX_TABLES_PER_ANSWER);
}

const subject = (t: ShownTable): string =>
  t.kind === "largest-transactions" ? `${t.kind} ${t.request.by}` : t.kind;

/** Whether two windows share a day; an open end reaches past every day. */
const overlap = ({ request: a }: ShownTable, { request: b }: ShownTable): boolean =>
  (a.from ?? "") < (b.to ?? "9") && (b.from ?? "") < (a.to ?? "9");
