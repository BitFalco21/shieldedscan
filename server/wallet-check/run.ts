import type { NodeRpcPort } from "../follow";
import { hasShieldedPart, type BlockShape } from "./block-shape";
import type { ServerAnswer } from "./check-server";
import type { Fault, FaultKind } from "./compare";
import type { ServerAddress } from "./grpc-stream";
import { judge, settledBy, voidReason, type Attempt, type Verdict, type VoidReason } from "./judge";
import { readTruth } from "./node-truth";
import { serverName } from "./servers";

/** Below our tip by this much, an ordinary reorg can no longer make a right answer look wrong. */
export const SETTLED_DEPTH = 10;
/** About two hours of blocks. After a longer pause the newest are checked and the gap is on record. */
export const MAX_BLOCKS = 300;
/** Before each further try. The last one outlasts a restart. */
export const RETRY_AFTER_MS = [5_000, 60_000, 300_000] as const;
/** No new try after this long: the next run is due within the hour. */
const RUN_DEADLINE_MS = 45 * 60_000;

export interface ServerResult {
  host: string;
  verdict: Verdict;
  tries: number;
  info: ServerAnswer["info"];
  firstByteMs: number | null;
  unknownFields: string[];
  /** The blocks it was held against, null when there was none. */
  range: { from: number; to: number } | null;
  /** Our own newest block when this server told us its own. */
  nodeTip: number;
}

export interface RunRecord {
  startedAt: number;
  finishedAt: number;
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
  /**
   * The last block each server was held against. By server, so that one which was behind or silent is
   * asked for what it missed: otherwise a fault could hide in the hours it did not answer.
   */
  lastCheckedHeights(): Promise<ReadonlyMap<string, number>>;
  unconfirmed(): Promise<Unconfirmed[]>;
  /** `kinds`: those that were seen again. None means that the warning did not repeat. */
  settle(warning: Unconfirmed, kinds: FaultKind[]): Promise<void>;
  save(run: RunRecord): Promise<void>;
}

export interface RunDeps {
  node: Pick<NodeRpcPort, "getBlock" | "getTipHeight">;
  store: RunStore;
  servers: readonly ServerAddress[];
  check: (
    server: ServerAddress,
    truth: readonly BlockShape[],
    options?: { timed: boolean },
  ) => Promise<ServerAnswer>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  log: (line: string) => void;
}

const sameFault = (a: Fault, b: Fault): boolean =>
  a.height === b.height && a.kind === b.kind && a.txid === b.txid && a.field === b.field;

/** The first fault of every kind: the one that is named, so the one that has to repeat. */
const firstOfEachKind = (faults: readonly Fault[]): Fault[] =>
  faults.filter((f, i) => faults.findIndex((g) => g.kind === f.kind) === i);

/**
 * Asks again for the blocks that earlier warnings name, and keeps the kinds of fault still there. When
 * the server is silent for one of them, nothing is settled: a later run tries again.
 */
async function recheck(deps: RunDeps): Promise<[Unconfirmed, FaultKind[]][]> {
  const settled: [Unconfirmed, FaultKind[]][] = [];
  for (const warning of await deps.store.unconfirmed()) {
    const server = deps.servers.find((s) => serverName(s) === warning.host);
    if (server === undefined) continue;
    const named = firstOfEachKind(warning.faults);
    const kinds = new Set<FaultKind>();
    let silent = false;
    for (const height of new Set(named.map((f) => f.height))) {
      const { attempt } = await deps.check(server, await readTruth(deps.node, height, height));
      if (attempt.kind === "no_answer") {
        silent = true;
        break;
      }
      for (const fault of attempt.comparison.faults)
        if (named.some((old) => sameFault(fault, old))) kinds.add(fault.kind);
    }
    if (!silent) settled.push([warning, [...kinds].sort()]);
  }
  return settled;
}

interface Asked {
  server: ServerAddress;
  truth: readonly BlockShape[];
  attempts: Attempt[];
  /** The newest answer that said something, and our tip at that time. */
  latest: ServerAnswer;
  nodeTip: number;
  firstByteMs: number | null;
}

/** Every server once, then only those without a clean answer, each time after a longer wait. */
async function askAll(
  deps: RunDeps,
  work: readonly { server: ServerAddress; truth: readonly BlockShape[] }[],
  deadline: number,
): Promise<Asked[]> {
  const asked: Asked[] = [];
  for (const { server, truth } of work) {
    const latest = await deps.check(server, truth, { timed: true });
    const nodeTip = await deps.node.getTipHeight();
    const { attempt, firstByteMs } = latest;
    asked.push({ server, truth, attempts: [attempt], latest, nodeTip, firstByteMs });
  }
  for (const wait of RETRY_AFTER_MS) {
    const open = asked.filter((a) => settledBy(a.attempts) === null);
    if (open.length === 0 || deps.now() + wait > deadline) break;
    await deps.sleep(wait);
    for (const entry of open) {
      const answer = await deps.check(entry.server, entry.truth);
      entry.attempts.push(answer.attempt);
      if (answer.info === null) continue;
      entry.latest = answer;
      entry.nodeTip = await deps.node.getTipHeight();
    }
  }
  return asked;
}

/** What the verdict rests on: the answer that settled it, or the widest one with a fault. */
function comparedRange(attempts: readonly Attempt[], verdict: Verdict): ServerResult["range"] {
  const settled = settledBy(attempts);
  if (settled !== null) return settled.comparison.range;
  if (verdict.state !== "warning") return null;
  return attempts.reduce<ServerResult["range"]>((widest, a) => {
    const range = a.kind === "answer" ? a.comparison.range : null;
    return range !== null && range.to > (widest?.to ?? -1) ? range : widest;
  }, null);
}

function toResult({ server, attempts, latest, nodeTip, firstByteMs }: Asked): ServerResult {
  const verdict = judge(attempts);
  return {
    host: serverName(server),
    verdict,
    tries: attempts.length,
    info: latest.info,
    firstByteMs,
    unknownFields: latest.unknownFields,
    range: comparedRange(attempts, verdict),
    nodeTip,
  };
}

/** Our node may be busy for a moment; that must not cost an hour's answers. */
const NODE_TRIES = 3;
const NODE_RETRY_MS = 5_000;

function patient({ node, sleep }: RunDeps): RunDeps["node"] {
  const again = async <T>(read: () => Promise<T>): Promise<T> => {
    for (let left = NODE_TRIES - 1; ; left--)
      try {
        return await read();
      } catch (error) {
        if (left === 0) throw error;
        await sleep(NODE_RETRY_MS);
      }
  };
  return {
    getBlock: (height) => again(() => node.getBlock(height)),
    getTipHeight: () => again(() => node.getTipHeight()),
  };
}

/** One run: null when there is no new block to ask anybody about. */
export async function runOnce(given: RunDeps): Promise<RunRecord | null> {
  const deps = { ...given, node: patient(given) };
  const started = deps.now();
  const to = (await deps.node.getTipHeight()) - SETTLED_DEPTH;
  const last = await deps.store.lastCheckedHeights();
  const oldest = to - MAX_BLOCKS + 1;
  const starts = deps.servers.map((server) => {
    const after = last.get(serverName(server));
    return { server, from: Math.max(after === undefined ? oldest : after + 1, oldest) };
  });
  const from = Math.min(...starts.map((s) => s.from));
  // No new block for the one that is furthest: it would pass for complete without being compared.
  if (Math.max(...starts.map((s) => s.from)) > to) return null;
  const record: RunRecord = {
    startedAt: Math.floor(started / 1000),
    finishedAt: 0,
    from,
    to,
    toHash: null,
    shieldedTxs: 0,
    void: null,
    results: [],
  };
  try {
    const settled = await recheck(deps);
    const truth = await readTruth(deps.node, from, to);
    const work = starts.map((s) => ({
      server: s.server,
      truth: truth.filter((block) => block.height >= s.from),
    }));
    const results = (await askAll(deps, work, started + RUN_DEADLINE_MS)).map(toResult);
    // Blocks this deep do not move. If ours did, it is our node that was elsewhere.
    const again = await readTruth(deps.node, to, to);
    const { hash } = truth.at(-1)!;
    record.toHash = hash;
    record.void =
      again[0]!.hash === hash ? voidReason(results.map((r) => r.verdict)) : "our_chain_moved";
    record.shieldedTxs = truth.reduce((n, b) => n + b.txs.filter(hasShieldedPart).length, 0);
    // A run that judges nobody confirms nothing either.
    if (record.void === null) {
      for (const [warning, kinds] of settled) await deps.store.settle(warning, kinds);
      record.results = results;
    }
  } catch (error) {
    // Whatever went wrong here is ours, a bug included: it is on record, and no server is judged by it.
    deps.log(`our side failed: ${error instanceof Error ? error.message : String(error)}`);
    record.void = "our_side";
  }
  record.finishedAt = Math.floor(deps.now() / 1000);
  await deps.store.save(record);
  return record;
}
