/**
 * Public light wallet servers, as our hourly check against our own node found them. What a wallet shows
 * is what its server sends, so a server that leaves something out can hide a payment.
 */

/** What is wrong with the blocks a server sends, as the page and the API group it. */
export const WALLET_FAULT_KINDS = [
  "block-missing",
  "block-repeated",
  "block-not-asked",
  "block-order",
  "hash",
  "prev-hash",
  "header",
  "time",
  "tree-size",
  "no-tree-size",
  "tx-missing",
  "tx-unknown",
  "tx-repeated",
  "tx-index",
  "count",
  "value",
  "order",
] as const;
export type WalletFaultKind = (typeof WALLET_FAULT_KINDS)[number];

export interface WalletFault {
  height: number;
  kind: WalletFaultKind;
  txid: string | null;
  /** The pool or the field it is about, as `ironwood[3].nullifier`. */
  field: string | null;
  expected: string | null;
  received: string | null;
}

/**
 * `checking`: it failed just now, and the next run has to see it again before we say more. `stuck`: it
 * is too far behind for an ordinary delay. `behind` and `no_answer` say nothing against what it sends.
 */
export const WALLET_SERVER_STATES = [
  "complete",
  "behind",
  "stuck",
  "warning",
  "checking",
  "no_answer",
] as const;
export type WalletServerState = (typeof WALLET_SERVER_STATES)[number];

export const WALLET_NO_ANSWER_REASONS = [
  "unreachable",
  "timeout",
  "refused",
  "oversize",
  "unreadable",
  "unsteady",
] as const;
export type WalletNoAnswerReason = (typeof WALLET_NO_ANSWER_REASONS)[number];

export interface WalletServerStatus {
  /** With its port when that is not 443. */
  host: string;
  state: WalletServerState;
  reason: WalletNoAnswerReason | null;
  /** Kinds of fault seen in two answers and again by a later run, in the last day: only in a `warning`. */
  faultKinds: WalletFaultKind[];
  /** The first of them, of those kinds alone. */
  faults: WalletFault[];
  /** What the server says of itself. */
  software: string | null;
  version: string | null;
  tip: number | null;
  /** Against our own node at that moment; never below 0. */
  blocksBehind: number | null;
  firstByteMs: number | null;
  /** The blocks its newest answer was held against. A `warning` may be about an earlier one. */
  comparedFrom: number | null;
  comparedTo: number | null;
  /** Checks over the last seven days, without one that still waits. Of those answered, some were complete and some had a warning. */
  week: { checks: number; answered: number; complete: number; warnings: number };
  /** Its state in each check of the last day, beside the report's `dayChecks`; null where it was not asked. */
  day: (WalletServerState | null)[];
}

export interface WalletServerRun {
  startedAt: number;
  finishedAt: number;
  fromHeight: number;
  toHeight: number;
  /** What a reader compares first with a node of their own. */
  toHash: string;
  shieldedTxs: number;
}

export interface WalletServerReport {
  /** The newest run that counts; null before the first. */
  run: WalletServerRun | null;
  /** In the order of the alphabet, which is no ranking. */
  servers: WalletServerStatus[];
  /** When each check of the last day that counts began, oldest first. */
  dayChecks: number[];
  /** Checks since `run` that judge nobody, because our own side did not add up. */
  discardedSince: number;
  asOf: number;
}

export const WALLET_CHECK_INTERVAL_SECONDS = 3_600;
/** Older than this, the results speak for then, not for now. */
export const WALLET_CHECK_STALE_SECONDS = 3 * 3_600;
/** About forty minutes of blocks: no ordinary delay explains it. */
export const WALLET_STUCK_BLOCKS = 100;

export const isWalletCheckStale = (report: WalletServerReport): boolean =>
  report.run !== null && report.asOf - report.run.finishedAt > WALLET_CHECK_STALE_SECONDS;

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);
const isText = (v: unknown) => typeof v === "string";
const orNull = (v: unknown, ok: (x: unknown) => boolean) => v === null || ok(v);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isIn = (set: readonly string[], v: unknown) => typeof v === "string" && set.includes(v);
const isListOf = (v: unknown, ok: (x: unknown) => boolean) => Array.isArray(v) && v.every(ok);

const isFault = (v: unknown) =>
  isRecord(v) &&
  isInt(v.height) &&
  isIn(WALLET_FAULT_KINDS, v.kind) &&
  [v.txid, v.field, v.expected, v.received].every((x) => orNull(x, isText));

function isStatus(v: unknown, checks: number): boolean {
  if (!isRecord(v) || !isRecord(v.week)) return false;
  const { checks: asked, answered, complete, warnings } = v.week;
  return (
    isText(v.host) &&
    isIn(WALLET_SERVER_STATES, v.state) &&
    orNull(v.reason, (x) => isIn(WALLET_NO_ANSWER_REASONS, x)) &&
    isListOf(v.faultKinds, (x) => isIn(WALLET_FAULT_KINDS, x)) &&
    isListOf(v.faults, isFault) &&
    // A warning without its reason, or a reason without its warning, would accuse for nothing.
    (v.state === "warning") === (v.faultKinds as unknown[]).length > 0 &&
    [v.software, v.version].every((x) => orNull(x, isText)) &&
    [v.tip, v.blocksBehind, v.firstByteMs, v.comparedFrom, v.comparedTo].every((x) =>
      orNull(x, isInt),
    ) &&
    [asked, answered, complete, warnings].every(isInt) &&
    Array.isArray(v.day) &&
    v.day.length === checks &&
    isListOf(v.day, (x) => orNull(x, (s) => isIn(WALLET_SERVER_STATES, s)))
  );
}

/** Whether the API's answer is a report the page can state: an unknown state is refused, not drawn. */
export function isWalletServerReport(value: unknown): value is WalletServerReport {
  if (!isRecord(value)) return false;
  const { run, servers, dayChecks, discardedSince, asOf } = value;
  return (
    (run === null ||
      (isRecord(run) &&
        [run.startedAt, run.finishedAt, run.fromHeight, run.toHeight, run.shieldedTxs].every(
          isInt,
        ) &&
        isText(run.toHash))) &&
    isListOf(dayChecks, isInt) &&
    isListOf(servers, (s) => isStatus(s, (dayChecks as number[]).length)) &&
    isInt(discardedSince) &&
    isInt(asOf)
  );
}
