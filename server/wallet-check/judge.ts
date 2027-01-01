import type { Comparison, Fault } from "./compare";
import type { NoAnswerReason } from "./grpc-stream";

/**
 * What the page says of one server after one run. `behind` and `no_answer` say nothing against the
 * data; `other_order` is apart from `differs`, since everything is there and unchanged.
 */
export type ServerState = "complete" | "behind" | "other_order" | "differs" | "no_answer";

/** One time of asking. */
export type Attempt =
  | { kind: "no_answer"; reason: NoAnswerReason }
  | {
      kind: "answer";
      comparison: Comparison;
      /** Its newest block lies before the end of the range: compared only as far as it goes. */
      behind: boolean;
    };

export interface Verdict {
  state: ServerState;
  /** Only for `no_answer`. */
  reason: NoAnswerReason | null;
  /** The faults that two answers share, none unless the state is about the data. */
  faults: Fault[];
}

/** A fault counts when this many separate answers show it, exactly the same. */
const ANSWERS_TO_AGREE = 2;

const key = (f: Fault): string =>
  JSON.stringify([f.height, f.kind, f.txid, f.field, f.expected, f.received]);

/** Whether to ask again: everything but a clean answer is worth another look before we say it. */
export function isSettled(attempt: Attempt): boolean {
  return attempt.kind === "answer" && attempt.comparison.faults.length === 0;
}

/**
 * From all attempts of one run, oldest first. A clean answer wins over faults before it, because a
 * fault we cannot repeat is not one we can state; a fault seen once, then silence, is no answer.
 */
export function judge(attempts: readonly Attempt[]): Verdict {
  const answers = attempts.filter((a) => a.kind === "answer");
  const clean = answers.find(isSettled);
  if (clean !== undefined)
    return { state: clean.behind ? "behind" : "complete", reason: null, faults: [] };
  const seen = new Map<string, { fault: Fault; times: number }>();
  for (const { comparison } of answers)
    for (const fault of comparison.faults) {
      const entry = seen.get(key(fault)) ?? { fault, times: 0 };
      entry.times += 1;
      seen.set(key(fault), entry);
    }
  const faults = [...seen.values()].filter((s) => s.times >= ANSWERS_TO_AGREE).map((s) => s.fault);
  if (faults.length > 0)
    return {
      state: faults.every((f) => f.kind === "order") ? "other_order" : "differs",
      reason: null,
      faults,
    };
  const silent = attempts.findLast((a) => a.kind === "no_answer");
  return { state: "no_answer", reason: silent?.reason ?? "unreadable", faults: [] };
}

export type VoidReason = "servers_agree_against_us" | "most_unreachable";

/**
 * Whether the run says more about us than about them. When most servers fail the same block, or most
 * do not answer, the likely fault is our node, our code or our network: nobody is judged.
 */
export function voidReason(verdicts: readonly Verdict[]): VoidReason | null {
  const answered = verdicts.filter((v) => v.state !== "no_answer");
  if (answered.length * 2 < verdicts.length) return "most_unreachable";
  const failing = new Map<number, number>();
  for (const { faults } of answered)
    for (const height of new Set(faults.map((f) => f.height)))
      failing.set(height, (failing.get(height) ?? 0) + 1);
  return [...failing.values()].some((n) => n * 2 > answered.length)
    ? "servers_agree_against_us"
    : null;
}
