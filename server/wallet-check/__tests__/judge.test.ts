import { describe, expect, it } from "vitest";

import type { Fault } from "../compare";
import { judge, voidReason, type Attempt, type Verdict } from "../judge";

const fault = (over: Partial<Fault> = {}): Fault => ({
  height: 10,
  kind: "tx-missing",
  txid: "a",
  ...over,
});
const answer = (faults: Fault[] = [], behind = false): Attempt => ({
  kind: "answer",
  behind,
  comparison: { faults, blocks: 1, shieldedTxs: 1, sendsTreeSizes: true },
});
const silence: Attempt = { kind: "no_answer", reason: "timeout" };
const order = fault({ kind: "order", txid: undefined });

describe("what may be said of a server", () => {
  it.each<[string, Attempt[], Verdict["state"]]>([
    ["a clean answer", [answer()], "complete"],
    ["right as far as it goes", [answer([], true)], "behind"],
    ["the same fault each time", [answer([fault()]), answer([fault()])], "differs"],
    ["a fault, then a clean answer", [answer([fault()]), answer()], "complete"],
    ["one fault among silences", [answer([fault()]), silence, silence, silence], "no_answer"],
    ["another fault each time", [answer([fault()]), answer([fault({ txid: "b" })])], "no_answer"],
    ["silence", [silence, silence], "no_answer"],
    ["another order each time", [answer([order]), answer([order])], "other_order"],
    ["another order and a loss", [answer([order, fault()]), answer([order, fault()])], "differs"],
  ])("%s", (_, attempts, state) => {
    const verdict = judge(attempts);
    expect(verdict.state).toBe(state);
    expect(verdict.faults.length > 0).toBe(state === "differs" || state === "other_order");
    expect(verdict.reason !== null).toBe(state === "no_answer");
  });
});

describe("when the fault is more likely ours", () => {
  const verdict = (state: Verdict["state"], faults: Fault[] = []): Verdict => ({
    state,
    faults,
    reason: null,
  });
  const good = verdict("complete");
  const bad = verdict("differs", [fault(), fault({ txid: "b" })]);
  const silent = verdict("no_answer");

  it.each<[string, Verdict[], ReturnType<typeof voidReason>]>([
    ["one bad among good", [bad, good, good], null],
    ["half of them fail the same block", [bad, bad, good, good], null],
    ["most fail the same block", [bad, bad, good], "servers_agree_against_us"],
    [
      "most fail, each another block",
      [bad, verdict("differs", [fault({ height: 11 })]), good],
      null,
    ],
    ["most are silent", [silent, silent, good], "most_unreachable"],
    ["nobody answers", [silent, silent], "most_unreachable"],
  ])("%s", (_, verdicts, reason) => {
    expect(voidReason(verdicts)).toBe(reason);
  });
});
