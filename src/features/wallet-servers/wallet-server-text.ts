import type { BadgeTone } from "@/components/Badge";
import {
  WALLET_SERVER_STATES,
  type WalletFaultKind,
  type WalletNoAnswerReason,
  type WalletServerReport,
  type WalletServerState,
  type WalletServerStatus,
} from "@/domain";
import { formatCount } from "@/lib/format";
import type { CheckSlot } from "./check-slots";

/** What the page says of each result: always what was sent to us, never what a server is or means. */
export const STATE_BADGE: Record<WalletServerState, { label: string; tone: BadgeTone }> = {
  complete: { label: "complete", tone: "accent" },
  behind: { label: "behind", tone: "outline" },
  stuck: { label: "stuck", tone: "warn" },
  warning: { label: "warning", tone: "warn" },
  checking: { label: "checking again", tone: "neutral" },
  no_answer: { label: "no answer", tone: "faint" },
};

const NO_ANSWER: Record<WalletNoAnswerReason, string> = {
  unreachable: "We could not connect.",
  timeout: "It did not finish its answer in time.",
  refused: "It refused our request.",
  oversize: "Its answer was larger than we accept.",
  unreadable: "We could not read its answer.",
  unsteady: "Its answers differed from one try to the next.",
};

const MISSING = "It left out a shielded transaction";
const CHANGED = "It sent a block that differs from the chain";
const FAULT: Record<WalletFaultKind, string> = {
  "tx-missing": MISSING,
  "block-missing": "It left out a block",
  // What the two do to a wallet was tried with a real one: `CheckNotes` says which.
  "no-tree-size":
    "It does not send the note counts a wallet starts from, so a wallet can refuse its blocks",
  order:
    "It sends some notes in another order than the chain, so a wallet can end up with wrong records",
  count: "It sent a transaction with parts missing or added",
  value: "It sent a transaction with changed contents",
  "tx-unknown": "It sent a transaction that is not in the block",
  "tx-repeated": "It sent a transaction twice",
  "tx-index": "It gave a transaction the wrong place in its block",
  "tree-size": "It sent a wrong note count",
  "block-repeated": "It sent a block twice",
  "block-not-asked": "It sent a block we did not ask for",
  "block-order": "It sent blocks out of order",
  hash: CHANGED,
  "prev-hash": CHANGED,
  header: CHANGED,
  time: "It sent a block with a wrong time",
};

export interface FaultLine {
  text: string;
  /** The block to ask for; null for one we did not ask for ourselves, which may not exist. */
  height: number | null;
}

/** One line for each thing that is wrong, with the first block it was seen in. */
export function faultLines(server: WalletServerStatus): FaultLine[] {
  const lines = new Map<string, FaultLine>();
  for (const kind of server.faultKinds) {
    const text = FAULT[kind];
    const height =
      kind === "block-not-asked"
        ? null
        : (server.faults.find((f) => f.kind === kind)?.height ?? null);
    if (!lines.has(text)) lines.set(text, { text, height });
  }
  return [...lines.values()];
}

/** The one line under a server that is not complete; a warning has its own lines. */
export function stateNote(server: WalletServerStatus): string | null {
  const tip = server.tip === null ? null : formatCount(server.tip);
  switch (server.state) {
    case "complete":
    case "warning":
      return null;
    case "behind":
      return server.comparedTo === null
        ? `Its newest block is ${tip}, so there was nothing new to compare.`
        : `Nothing wrong up to its newest block, ${tip}. Later payments are not there yet.`;
    case "stuck":
      return `Its newest block is ${tip}. A wallet using it misses every payment since.`;
    case "checking":
      return "Something did not match. We say what once a second check has seen it too.";
    case "no_answer":
      return `${server.reason === null ? "" : `${NO_ANSWER[server.reason]} `}This says nothing about its data.`;
  }
}

/** One or two blocks is the time a block takes to travel. */
const UP_TO_DATE = 2;
export const behindText = (blocks: number | null): string =>
  blocks === null ? "—" : blocks <= UP_TO_DATE ? "up to date" : formatCount(blocks);

const stateCounts = (states: readonly (WalletServerState | null)[]) =>
  WALLET_SERVER_STATES.map((state) => ({
    state,
    n: states.filter((s) => s === state).length,
  })).filter(({ n }) => n > 0);

/** "22 complete, 1 warning": what the bars show, in words. */
export const dayText = (day: readonly (WalletServerState | null)[]): string =>
  stateCounts(day)
    .map(({ state, n }) => `${n} ${STATE_BADGE[state].label}`)
    .join(", ") || "no check yet";

const SLOT_TIME = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

/** "2 Jan, 10:03 UTC"; "about" for an hour in which no check ran. */
export const slotText = ({ at, ran }: Pick<CheckSlot, "at" | "ran">): string => {
  const [date, time] = SLOT_TIME.format(at * 1000).split(", ");
  return `${date}, ${ran ? "" : "about "}${time} UTC`;
};

/** Silence is kept apart from faults: "answered 166 of 168, complete in 160 of those". */
export function weekText({ checks, answered, complete }: WalletServerStatus["week"]): string {
  if (answered === checks)
    return `7 days: complete in ${formatCount(complete)} of ${formatCount(checks)} checks`;
  const heard = `7 days: answered ${formatCount(answered)} of ${formatCount(checks)} checks`;
  return answered === 0 ? heard : `${heard}, complete in ${formatCount(complete)} of those`;
}

const SENTENCE: Record<
  Exclude<WalletServerState, "complete">,
  readonly [one: string, many: string]
> = {
  warning: ["has a warning from the last day", "have a warning from the last day"],
  stuck: ["is stuck on an old block", "are stuck on an old block"],
  behind: ["is a little behind", "are a little behind"],
  checking: ["is being checked again", "are being checked again"],
  no_answer: ["did not answer", "did not answer"],
};

/** "1 has a warning. 2 did not answer." Every server that is not in the large figure is in here. */
export function othersText(report: WalletServerReport): string {
  return stateCounts(report.servers.map((s) => s.state))
    .flatMap(({ state, n }) =>
      state === "complete" ? [] : [`${n} ${SENTENCE[state][n === 1 ? 0 : 1]}.`],
    )
    .join(" ");
}
