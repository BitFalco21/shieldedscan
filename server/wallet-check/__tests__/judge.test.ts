import { describe, expect, it } from "vitest";

import type { Fault } from "../compare";
import { judge, voidReason, type Attempt, type Verdict } from "../judge";

const fault = (over: Partial<Fault> = {}): Fault => ({
  height: 10,
  kind: "tx-missing",
  txid: "a",
  ...over,
});
const answer = (faults: Fault[] = [], behind = false, to = 20): Attempt => ({
  kind: "answer",
  behind,
  comparison: { faults, range: { from: 1, to }, shieldedTxs: 1 },
});
const silence: Attempt = { kind: "no_answer", reason: "timeout" };
const order = fault({ kind: "order", txid: undefined });

describe("what may be said of a server", () => {
  it.each<[string, Attempt[], Verdict["state"], Verdict["reason"]]>([
    ["a clean answer", [answer()], "complete", null],
    ["right as far as it goes", [answer([], true)], "behind", null],
    ["the same fault each time", [answer([fault()]), answer([fault()])], "warning", null],
    ["a fault, then a clean answer", [answer([fault()]), answer()], "complete", null],
    [
      "a fault, then clean short of it",
      [answer([fault()]), answer([], true, 9)],
      "no_answer",
      "unsteady",
    ],
    ["a fault, then clean just past it", [answer([fault()]), answer([], true, 10)], "behind", null],
    ["a fault among silences", [answer([fault()]), silence, silence], "no_answer", "timeout"],
    [
      "another fault each time",
      [answer([fault()]), answer([fault({ txid: "b" })])],
      "no_answer",
      "unsteady",
    ],
    ["a fault and no time for more", [answer([fault()])], "no_answer", "unsteady"],
    ["silence", [silence, silence], "no_answer", "timeout"],
    ["two faults each time", [answer([order, fault()]), answer([order, fault()])], "warning", null],
  ])("%s", (_, attempts, state, reason) => {
    const verdict = judge(attempts);
    expect(verdict).toMatchObject({ state, reason });
    expect(verdict.faults.length > 0).toBe(state === "warning");
  });
});

describe("when the fault is more likely ours", () => {
  const verdict = (state: Verdict["state"], faults: Fault[] = []): Verdict => ({
    state,
    faults,
    reason: null,
  });
  const good = verdict("complete");
  const bad = verdict("warning", [fault(), fault({ txid: "b" })]);
  const silent = verdict("no_answer");

  it.each<[string, Verdict[], ReturnType<typeof voidReason>]>([
    ["one bad among good", [bad, good, good], null],
    ["half of them fail the same block", [bad, bad, good, good], null],
    ["most fail the same block", [bad, bad, good], "servers_agree_against_us"],
    [
      "most fail, each another block",
      [bad, verdict("warning", [fault({ height: 11 })]), good],
      null,
    ],
    ["most are silent", [silent, silent, good], "most_unreachable"],
    ["nobody answers", [silent, silent], "most_unreachable"],
  ])("%s", (_, verdicts, reason) => {
    expect(voidReason(verdicts)).toBe(reason);
  });
});
