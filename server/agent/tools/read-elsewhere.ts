import { asRecord } from "./json";

/**
 * Parts of a `/v1` answer the agent already reads from another route, where they arrive as finished
 * text with a note of their own. Shown twice they would disagree: the reorg summary's rate may be
 * null while the rate itself stands beside it, and the counts by kind include the coinbase that the
 * records' note says is left out.
 */
const READ_ELSEWHERE: Readonly<Record<string, readonly string[]>> = {
  "/v1/reorgs/summary": ["orphanRate", "weeks", "weeksAsOf"],
  "/v1/analytics/records": ["data.transactionsByKind"],
  "/v1/nodes": ["data.releases"],
};

/** The answer without them, their reasons in `unknowns`, or the note that opens with their name. */
export function withoutReadElsewhere(path: string, payload: unknown): unknown {
  const body = asRecord(payload);
  const gone = READ_ELSEWHERE[path];
  if (gone === undefined || body === null) return payload;
  const kept = (o: Record<string, unknown>, prefix = "") =>
    Object.fromEntries(
      Object.entries(o).filter(
        ([key]) => !gone.some((g) => `${prefix}${key}.`.startsWith(`${g}.`)),
      ),
    );
  const names = gone.map((g) => `${g.split(".").at(-1)} `);
  const out = kept(body);
  const data = asRecord(body.data);
  const unknowns = asRecord(body.unknowns);
  if (data !== null) out.data = kept(data, "data.");
  if (unknowns !== null) out.unknowns = kept(unknowns);
  if (Array.isArray(body.notes)) {
    out.notes = body.notes.filter((note) => !names.some((n) => String(note).startsWith(n)));
  }
  return out;
}
