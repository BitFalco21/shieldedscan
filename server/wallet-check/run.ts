import type { NodeRpcPort } from "../follow";
import { hasShieldedPart, type BlockShape } from "./block-shape";
import type { ServerAnswer } from "./check-server";
import type { Fault, FaultKind } from "./compare";
import type { ServerAddress } from "./grpc-stream";
import { isSettled, judge, voidReason, type Attempt, type Verdict, type VoidReason } from "./judge";
import { readTruth } from "./node-truth";
import { serverName } from "./servers";
import { TruthError } from "./truth";

/** Below our tip by this much, an ordinary reorg can no longer make a right answer look wrong. */
export const SETTLED_DEPTH = 10;
/** About two hours of blocks. After a longer pause the newest are checked and the gap is on record. */
export const MAX_BLOCKS = 300;
/** Before each further try. The last one outlasts a restart. */
export const RETRY_AFTER_MS = [5_000, 60_000, 300_000] as const;
/** No new try after this long: the next run is due within the hour. */
const RUN_DEADLINE_MS = 45 * 60_000;
/** Of one earlier warning, how many blocks are asked for again. */
const RECHECKED_BLOCKS = 5;

export interface ServerResult {
  host: string;
  verdict: Verdict;
  tries: number;
  info: ServerAnswer["info"];
  firstByteMs: number | null;
  unknownFields: string[];
}

export interface RunRecord {
  startedAt: number;
  from: number;
  to: number;
  /** Null when our own side did not add up. */
  toHash: string | null;
  shieldedTxs: number;
  /** A void run judges nobody: its results are not kept. */
  void: VoidReason | "our_side" | "our_chain_moved" | null;
  results: ServerResult[];
}

/** A warning that a later run has to see again before the page says it. */
export interface Unconfirmed {
  runId: string;
  host: string;
  faults: Fault[];
}

export interface RunStore {
  /** The last block of the last run that was not void. */
  lastCheckedHeight(): Promise<number | null>;
  unconfirmed(): Promise<Unconfirmed[]>;
  /** `kinds`: those that were seen again. None means that the warning did not repeat. */
  settle(warning: Unconfirmed, kinds: FaultKind[]): Promise<void>;
  save(run: RunRecord): Promise<void>;
}

export interface RunDeps {
  node: Pick<NodeRpcPort, "getBlock" | "getTipHeight">;
  store: RunStore;
  servers: readonly ServerAddress[];
  check: (server: ServerAddress, truth: readonly BlockShape[]) => Promise<ServerAnswer>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  log: (line: string) => void;
}

const sameFault = (a: Fault, b: Fault): boolean =>
  a.height === b.height && a.kind === b.kind && a.txid === b.txid && a.field === b.field;

/** The blocks to ask for again: one for every kind of fault, then others while there is room. */
function heightsToRecheck(faults: readonly Fault[]): number[] {
  const firsts = faults.filter((f, i) => faults.findIndex((g) => g.kind === f.kind) === i);
  const heights = [...new Set([...firsts, ...faults].map((f) => f.height))];
  return heights.slice(0, Math.max(RECHECKED_BLOCKS, firsts.length));
}

/**
 * Asks again for blocks of earlier warnings, and keeps the kinds of fault that are still there. When
 * the server is silent for one of them, nothing is settled: a later run tries again.
 */
async function recheck(deps: RunDeps): Promise<void> {
  for (const warning of await deps.store.unconfirmed()) {
    const server = deps.servers.find((s) => serverName(s) === warning.host);
    if (server === undefined) continue;
    const kinds = new Set<FaultKind>();
    let silent = false;
    for (const height of heightsToRecheck(warning.faults)) {
      const { attempt } = await deps.check(server, await readTruth(deps.node, height, height));
      if (attempt.kind === "no_answer") {
        silent = true;
        break;
      }
      for (const fault of attempt.comparison.faults)
        if (warning.faults.some((old) => sameFault(fault, old))) kinds.add(fault.kind);
    }
    if (!silent) await deps.store.settle(warning, [...kinds].sort());
  }
}

interface Asked {
  server: ServerAddress;
  attempts: Attempt[];
  /** The newest answer that said something. */
  latest: ServerAnswer;
}

/** Every server once, then only those without a clean answer, each time after a longer wait. */
async function askAll(
  deps: RunDeps,
  truth: readonly BlockShape[],
  deadline: number,
): Promise<Asked[]> {
  const asked: Asked[] = [];
  for (const server of deps.servers) {
    const latest = await deps.check(server, truth);
    asked.push({ server, attempts: [latest.attempt], latest });
  }
  for (const wait of RETRY_AFTER_MS) {
    const open = asked.filter((a) => !a.attempts.some(isSettled));
    if (open.length === 0 || deps.now() + wait > deadline) break;
    await deps.sleep(wait);
    for (const entry of open) {
      const answer = await deps.check(entry.server, truth);
      entry.attempts.push(answer.attempt);
      if (answer.info !== null) entry.latest = answer;
    }
  }
  return asked;
}

const toResult = ({ server, attempts, latest }: Asked): ServerResult => ({
  host: serverName(server),
  verdict: judge(attempts),
  tries: attempts.length,
  info: latest.info,
  firstByteMs: latest.firstByteMs,
  unknownFields: latest.unknownFields,
});

/** One run: null when there is no new block to ask about. */
export async function runOnce(deps: RunDeps): Promise<RunRecord | null> {
  const started = deps.now();
  const to = (await deps.node.getTipHeight()) - SETTLED_DEPTH;
  const last = await deps.store.lastCheckedHeight();
  const from = Math.max((last ?? 0) + 1, to - MAX_BLOCKS + 1);
  if (from > to) return null;
  const record: RunRecord = {
    startedAt: Math.floor(started / 1000),
    from,
    to,
    toHash: null,
    shieldedTxs: 0,
    void: null,
    results: [],
  };
  try {
    await recheck(deps);
    const truth = await readTruth(deps.node, from, to);
    const results = (await askAll(deps, truth, started + RUN_DEADLINE_MS)).map(toResult);
    // Blocks this deep do not move. If ours did, it is our node that was elsewhere.
    const again = await readTruth(deps.node, to, to);
    const { hash } = truth.at(-1)!;
    record.toHash = hash;
    const answered = results.map((r) => r.verdict);
    record.void = again[0]!.hash === hash ? voidReason(answered) : "our_chain_moved";
    record.shieldedTxs = truth.reduce((n, b) => n + b.txs.filter(hasShieldedPart).length, 0);
    if (record.void === null) record.results = results;
  } catch (error) {
    if (!(error instanceof TruthError)) throw error;
    deps.log(`our side does not add up: ${error.message}`);
    record.void = "our_side";
  }
  await deps.store.save(record);
  return record;
}
