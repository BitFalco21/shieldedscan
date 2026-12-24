import {
  everyKeySigns,
  readPqInputScript,
  type PqInputSpend,
  type PqPolicy,
  type Transaction,
} from "@/domain";
import { nodeSaysNotFound } from "./chain-source";
import type { RpcTransaction } from "@/data/chain/rpc-types";
import { PQ_ADDRESS_MAX_ROWS } from "./pq-address";

/** The node's half: a transaction's post-quantum input scripts, in input order. */
export type PqScriptReader = (txid: string) => Promise<string[] | undefined>;

/** The index's half: how often a lock has been spent from, and one transaction that did. */
export interface PqLockReader {
  pqLockSummary(lock: string, maxRows: number): Promise<{ spendCount: number } | null>;
  pqLockSpendTxid(lock: string): Promise<string | null>;
}

/**
 * How long a page waits for spend details before rendering without them. The page's own read of
 * the API gives up at 9 s; these details annotate it and must never be what makes it slow.
 */
export const PQ_READ_DEADLINE_MS = 2_500;

/** How long a failed read is not retried: a node that is down is not asked on every view. */
const RETRY_AFTER_MS = 60_000;

/**
 * Reads a transaction's post-quantum input scripts from the node: `pqvin[].scriptSig.hex` of the
 * verbose transaction. Undefined when the node does not know it; `""` for an input it sent no
 * script for. Give it a client of its own with a short timeout (`HttpNodeRpc`'s `timeoutMs`).
 */
export function nodePqScriptReader(rpc: {
  getRawTransaction(txid: string): Promise<Pick<RpcTransaction, "pqvin">>;
}): PqScriptReader {
  return async (txid) => {
    try {
      const raw = await rpc.getRawTransaction(txid);
      return (raw.pqvin ?? []).map((vin) => vin.scriptSig?.hex ?? "");
    } catch (error) {
      if (nodeSaysNotFound(error)) return undefined;
      throw error;
    }
  };
}

type ScriptReading = Omit<PqInputSpend, "addressSpends">;

/** A bounded map: the oldest entry goes when it is full. */
class Bounded<V> {
  readonly #map = new Map<string, V>();
  constructor(readonly max: number) {}
  get(key: string): V | undefined {
    return this.#map.get(key);
  }
  set(key: string, value: V): void {
    if (this.#map.size >= this.max) {
      const oldest = this.#map.keys().next();
      if (!oldest.done) this.#map.delete(oldest.value);
    }
    this.#map.set(key, value);
  }
  delete(key: string): void {
    this.#map.delete(key);
  }
  clear(): void {
    this.#map.clear();
  }
}

/**
 * A transaction's readings, or `unreadable` when a script did not pair with its input's lock:
 * remembered for good once confirmed, since a confirmed transaction's scripts never change.
 */
const readings = new Bounded<ScriptReading[] | "unreadable">(2_000);
/** A lock's policy, `null` for a body that is no template, or `unreadable` as above. */
const policies = new Bounded<PqPolicy | null | "unreadable">(2_000);
/** When a txid's or a lock's read last failed, so it is not retried until `RETRY_AFTER_MS`. */
const failures = new Bounded<number>(2_000);

/** Clears every cache; for tests. */
export function resetPqSpendCaches(): void {
  readings.clear();
  policies.clear();
  failures.clear();
}

const TIMED_OUT = Symbol("timed out");

/** `work`, or `TIMED_OUT` once `ms` have passed. Work left running finishes into the caches. */
async function withDeadline<T>(work: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function recentlyFailed(key: string): boolean {
  const at = failures.get(key);
  if (at === undefined) return false;
  if (Date.now() - at < RETRY_AFTER_MS) return true;
  failures.delete(key);
  return false;
}

/** The scripts of `txid`, read against its inputs' locks; null when any input does not pair. */
async function readScripts(
  txid: string,
  confirmed: boolean,
  locks: readonly { inputIndex: number; lock: string }[],
  scripts: PqScriptReader,
): Promise<ScriptReading[] | null> {
  const known = readings.get(txid);
  if (known !== undefined) return known === "unreadable" ? null : known;
  if (recentlyFailed(`tx:${txid}`)) return null;
  let hexes: string[] | undefined;
  try {
    hexes = await scripts(txid);
  } catch {
    hexes = undefined;
  }
  // No answer, a count that does not fit, or a script the node left out: try again later.
  if (hexes === undefined || hexes.length !== locks.length || hexes.some((h) => h === "")) {
    failures.set(`tx:${txid}`, Date.now());
    return null;
  }
  const read: ScriptReading[] = [];
  for (const [i, { inputIndex, lock }] of locks.entries()) {
    const reading = readPqInputScript(hexes[i]!, lock);
    if (reading === null) {
      // The node's script does not hash to the coin's lock: never report part of a transaction.
      if (confirmed) readings.set(txid, "unreadable");
      return null;
    }
    read.push({ inputIndex, ...reading });
  }
  if (confirmed) readings.set(txid, read);
  return read;
}

/**
 * What each post-quantum input of `tx` shows, read from its script, within `deadlineMs`. Each
 * input's script must hash to the lock of the coin it spends, which also proves the pairing of
 * scripts to inputs; one that does not makes the whole reading null, never a partial list.
 *
 * Undefined when the transaction has no post-quantum input, or no node is there to ask. Null when
 * the node's answer could not be read in time or does not fit the transaction. The address's spend
 * count is read only for an input whose every key signs every spend, the one case it bounds.
 */
export async function pqSpendsOf(
  tx: Transaction,
  scripts: PqScriptReader | undefined,
  index: Pick<PqLockReader, "pqLockSummary"> | undefined,
  deadlineMs = PQ_READ_DEADLINE_MS,
): Promise<PqInputSpend[] | null | undefined> {
  const locks = tx.transparentInputs.flatMap((input, inputIndex) =>
    input.pqLock === undefined ? [] : [{ inputIndex, lock: input.pqLock }],
  );
  if (locks.length === 0 || scripts === undefined) return undefined;
  if (locks.length > MAX_PQ_SCRIPTS) return null;

  const started = Date.now();
  const read = await withDeadline(
    readScripts(tx.txid, tx.blockHeight !== null, locks, scripts),
    deadlineMs,
  );
  if (read === TIMED_OUT || read === null) return null;

  // The spend counts share what is left of the deadline, and a late one costs only its own line:
  // the scripts were read, so the panel still shows them. A count that ran late is not asked for
  // again for a minute, so a busy lock does not leave one more query running on every view.
  const remaining = Math.max(0, deadlineMs - (Date.now() - started));
  const lockOf = new Map(locks.map((l) => [l.inputIndex, l.lock]));
  const counted = [
    ...new Set(
      read
        .filter((r) => r.policy !== null && everyKeySigns(r.policy))
        .map((r) => lockOf.get(r.inputIndex)!),
    ),
  ];
  const counts = new Map(
    await Promise.all(
      counted.map(async (lock): Promise<[string, number | null]> => {
        if (!index || recentlyFailed(`count:${lock}`)) return [lock, null];
        const summary = await withDeadline(
          index.pqLockSummary(lock, PQ_ADDRESS_MAX_ROWS).catch(() => undefined),
          remaining,
        );
        if (summary === TIMED_OUT || summary === undefined) {
          failures.set(`count:${lock}`, Date.now());
          return [lock, null];
        }
        return [lock, summary?.spendCount ?? null];
      }),
    ),
  );
  return read.map((r) => ({
    ...r,
    addressSpends: counts.get(lockOf.get(r.inputIndex)!) ?? null,
  }));
}

/**
 * Most scripts read for one answer. Each is hashed on the main thread, and a transaction may hold
 * thousands: past this the panel says it could not be read.
 */
const MAX_PQ_SCRIPTS = 500;

/**
 * Who must sign to spend from a lock, read off one of its spends (any spend reveals the same
 * body), within `deadlineMs`. A policy for a template body, null for a body that is no template,
 * undefined when it could not be read: never spent from, a failure, or the deadline.
 */
export async function pqPolicyOf(
  lock: string,
  scripts: PqScriptReader | undefined,
  index: Pick<PqLockReader, "pqLockSpendTxid">,
  deadlineMs = PQ_READ_DEADLINE_MS,
): Promise<PqPolicy | null | undefined> {
  const known = policies.get(lock);
  if (known !== undefined) return known === "unreadable" ? undefined : known;
  if (scripts === undefined || recentlyFailed(`lock:${lock}`)) return undefined;

  const work = async (): Promise<PqPolicy | null | undefined> => {
    try {
      const txid = await index.pqLockSpendTxid(lock);
      if (txid === null) return undefined;
      const hexes = await scripts(txid);
      if (hexes === undefined || hexes.some((h) => h === "")) {
        failures.set(`lock:${lock}`, Date.now());
        return undefined;
      }
      for (const hex of hexes.slice(0, MAX_PQ_SCRIPTS)) {
        const reading = readPqInputScript(hex, lock);
        if (reading !== null) {
          policies.set(lock, reading.policy);
          return reading.policy;
        }
      }
      // A confirmed spend of this lock whose scripts do not hash to it: the same answer every time.
      policies.set(lock, "unreadable");
      return undefined;
    } catch {
      failures.set(`lock:${lock}`, Date.now());
      return undefined;
    }
  };
  const result = await withDeadline(work(), deadlineMs);
  return result === TIMED_OUT ? undefined : result;
}
