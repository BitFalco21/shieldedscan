import {
  WALLET_CHECK_INTERVAL_SECONDS,
  type WalletServerReport,
  type WalletServerState,
  type WalletServerStatus,
} from "@/domain";

/**
 * Invented servers, one in each state the page has to draw, with a long name, a port, a server that
 * was added during the day and an hour whose check was lost. Times sit before `asOf`, the wall clock
 * by default, because the page judges the age of a check against the reader's clock.
 */
const DAY_HOURS = 24;
const LOST_HOUR = 18;
const DAY_CHECKS = DAY_HOURS - 1;
const TIP = 2_481_040;
const FROM = 2_480_882;
// The sample chain has this block and the ones the faults name, so their links open.
const TO = 2_481_030;

const day = (usual: WalletServerState, now: WalletServerState = usual) =>
  Array.from({ length: DAY_CHECKS }, (_, i) => (i === DAY_CHECKS - 1 ? now : usual));

const server = (
  host: string,
  over: Partial<WalletServerStatus> & Pick<WalletServerStatus, "state">,
): WalletServerStatus => ({
  host,
  reason: null,
  faultKinds: [],
  faults: [],
  software: "lightwalletd",
  version: "0.7.0",
  tip: TIP,
  blocksBehind: 0,
  firstByteMs: 184,
  comparedFrom: FROM,
  comparedTo: TO,
  week: { checks: 168, answered: 168, complete: 168, warnings: 0 },
  day: day(over.state),
  ...over,
});

export function getWalletServers(asOf: number = Math.floor(Date.now() / 1000)): WalletServerReport {
  const startedAt = asOf - 1_500;
  return {
    run: {
      startedAt,
      finishedAt: startedAt + 420,
      fromHeight: FROM,
      toHeight: TO,
      toHash: "00000000012bd2b3b4b7ab5ae7ac0c0d0b41d6a4f5b0f1cf0b2f1a0f5a4c7e19",
      shieldedTxs: 312,
    },
    servers: [
      server("behind.example", {
        state: "behind",
        tip: TIP - 40,
        blocksBehind: 40,
        comparedTo: TIP - 40,
        week: { checks: 168, answered: 168, complete: 167, warnings: 0 },
        day: day("complete", "behind"),
      }),
      server("checking.example", {
        state: "checking",
        week: { checks: 167, answered: 167, complete: 167, warnings: 0 },
        day: day("complete", "checking"),
      }),
      server("complete.example", { state: "complete" }),
      server("light-wallet-server.frankfurt.a-long-provider-name.example:9067", {
        state: "complete",
        software: "ztreamer",
        version: "1.11.1",
        tip: TIP - 1,
        blocksBehind: 1,
        firstByteMs: 1_240,
      }),
      server("new.example", {
        state: "complete",
        week: { checks: 3, answered: 3, complete: 3, warnings: 0 },
        day: day("complete").map((s, i) => (i < DAY_CHECKS - 3 ? null : s)),
      }),
      server("order.example", {
        state: "warning",
        faultKinds: ["no-tree-size", "order"],
        faults: [
          fault(TO - 9, "no-tree-size", "ironwood", "1204552", "0"),
          fault(TO - 4, "order", "ironwood", null, null),
        ],
        week: { checks: 168, answered: 166, complete: 0, warnings: 166 },
      }),
      server("short.example", {
        state: "warning",
        faultKinds: ["tx-missing"],
        faults: [fault(TO - 2, "tx-missing", null, null, null, "ab".repeat(32))],
        week: { checks: 168, answered: 168, complete: 166, warnings: 2 },
        day: day("complete", "warning"),
      }),
      server("silent.example", {
        state: "no_answer",
        reason: "timeout",
        software: null,
        version: null,
        tip: null,
        blocksBehind: null,
        firstByteMs: null,
        comparedFrom: null,
        comparedTo: null,
        week: { checks: 168, answered: 0, complete: 0, warnings: 0 },
      }),
      server("stuck.example", {
        state: "stuck",
        tip: 2_431_000,
        blocksBehind: TIP - 2_431_000,
        comparedFrom: null,
        comparedTo: null,
        week: { checks: 168, answered: 168, complete: 0, warnings: 0 },
      }),
    ],
    dayChecks: Array.from(
      { length: DAY_HOURS },
      (_, i) => startedAt - (DAY_HOURS - 1 - i) * WALLET_CHECK_INTERVAL_SECONDS,
    ).filter((_, i) => i !== LOST_HOUR),
    discardedSince: 0,
    asOf,
  };
}

function fault(
  height: number,
  kind: WalletServerStatus["faultKinds"][number],
  field: string | null,
  expected: string | null,
  received: string | null,
  txid: string | null = null,
) {
  return { height, kind, txid, field, expected, received };
}
