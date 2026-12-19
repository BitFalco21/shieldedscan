import { readPqInputScript, type PqInputSpend, type PqPolicy, type Transaction } from "@/domain";
import { PQ_ADDRESS_MAX_ROWS } from "./pq-address";

/** The node's half: a transaction's post-quantum input scripts, in input order. */
export type PqScriptReader = (txid: string) => Promise<string[] | undefined>;

/** The index's half: how often a lock has been spent from, and one transaction that did. */
export interface PqLockReader {
  pqLockSummary(lock: string, maxRows: number): Promise<{ spendCount: number } | null>;
  pqLockSpendTxid(lock: string): Promise<string | null>;
}

type ScriptReading = Omit<PqInputSpend, "addressSpends">;

/** A bounded map: the oldest entry goes when it is full. Confirmed spends never change. */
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
  clear(): void {
    this.#map.clear();
  }
}

const readings = new Bounded<ScriptReading[]>(2_000);
const policies = new Bounded<PqPolicy | null>(2_000);

/** Clears both caches; for tests. */
export function resetPqSpendCaches(): void {
  readings.clear();
  policies.clear();
}

/**
 * What each post-quantum input of `tx` shows, read from its script. The node is asked once per
 * transaction (a confirmed one is remembered); each input's script must hash to the lock of the
 * coin it spends, which also proves the pairing of scripts to inputs. An input whose script does
 * not is left out.
 *
 * Undefined when the transaction has no post-quantum input, or no node is there to ask. Null when
 * the node's answer could not be read or does not fit the transaction.
 */
export async function pqSpendsOf(
  tx: Transaction,
  scripts: PqScriptReader | undefined,
  index: Pick<PqLockReader, "pqLockSummary"> | undefined,
): Promise<PqInputSpend[] | null | undefined> {
  const pqInputs = tx.transparentInputs.flatMap((input, inputIndex) =>
    input.pqLock === undefined ? [] : [{ inputIndex, lock: input.pqLock }],
  );
  if (pqInputs.length === 0 || scripts === undefined) return undefined;

  let read = readings.get(tx.txid);
  if (read === undefined) {
    let hexes: string[] | undefined;
    try {
      hexes = await scripts(tx.txid);
    } catch {
      return null;
    }
    if (hexes === undefined || hexes.length !== pqInputs.length) return null;
    read = pqInputs.flatMap(({ inputIndex, lock }, i) => {
      const reading = readPqInputScript(hexes[i]!, lock);
      return reading === null ? [] : [{ inputIndex, ...reading }];
    });
    if (tx.blockHeight !== null) readings.set(tx.txid, read);
  }

  // The spend counts are as of now, so never remembered: an index read each, per distinct lock.
  const counts = new Map<string, number | null>();
  for (const { lock } of pqInputs) {
    if (counts.has(lock)) continue;
    let count: number | null = null;
    if (index) {
      try {
        count = (await index.pqLockSummary(lock, PQ_ADDRESS_MAX_ROWS))?.spendCount ?? null;
      } catch {
        count = null;
      }
    }
    counts.set(lock, count);
  }
  const lockOf = new Map(pqInputs.map((p) => [p.inputIndex, p.lock]));
  return read.map((r) => ({ ...r, addressSpends: counts.get(lockOf.get(r.inputIndex)!) ?? null }));
}

/**
 * Who must sign to spend from a lock, read off one of its spends: any spend reveals the same body.
 * Null when it was never spent from, the body is not a template, or the read failed; a read that
 * failed is not remembered, an answer is.
 */
export async function pqPolicyOf(
  lock: string,
  scripts: PqScriptReader | undefined,
  index: Pick<PqLockReader, "pqLockSpendTxid">,
): Promise<PqPolicy | null> {
  const known = policies.get(lock);
  if (known !== undefined) return known;
  if (scripts === undefined) return null;
  try {
    const txid = await index.pqLockSpendTxid(lock);
    if (txid === null) return null;
    const hexes = await scripts(txid);
    if (hexes === undefined) return null;
    for (const hex of hexes) {
      const reading = readPqInputScript(hex, lock);
      if (reading !== null) {
        policies.set(lock, reading.policy);
        return reading.policy;
      }
    }
    return null;
  } catch {
    return null;
  }
}
