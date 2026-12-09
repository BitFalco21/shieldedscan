import captured from "./tx-layout.json";
import type { IndexedTxShape } from "../fee-convention";
import { overwinteredAt } from "../tx-layout";
import {
  transparentInputBytes,
  transparentOutputBytes,
  zip317LogicalActions,
  type Zip317Terms,
} from "../zip317";

/**
 * Mainnet transactions captured from the node by `scripts/capture-tx-layout-fixtures.mjs`: every
 * version and era, the CompactSize boundaries, OP_RETURN deposits, and the widest transaction on
 * the chain (13,538 inputs). Script lengths are histograms (length → count).
 */
export interface CapturedTx {
  txid: string;
  height: number;
  version: number;
  overwintered: boolean;
  size: number;
  inputScriptSigBytes: Record<string, number>;
  outputScriptBytes: Record<string, Record<string, number>>;
  sproutJoinSplits: number;
  saplingSpends: number;
  saplingOutputs: number;
  orchardActions: number;
  ironwoodActions: number;
}

export const CAPTURED_TXS: readonly CapturedTx[] = captured.transactions as CapturedTx[];

function sumOf(h: Record<string, number>, size: (len: number) => number): number {
  return Object.entries(h).reduce((s, [len, n]) => s + n * size(Number(len)), 0);
}

const countOf = (h: Record<string, number> | undefined) =>
  Object.values(h ?? {}).reduce((s, n) => s + n, 0);

/** The node-byte truth: ZIP 317's terms from the actual scripts. */
export function capturedTerms(t: CapturedTx): Zip317Terms {
  return {
    transparentInputBytes: sumOf(t.inputScriptSigBytes, transparentInputBytes),
    transparentOutputBytes: Object.values(t.outputScriptBytes).reduce(
      (s, h) => s + sumOf(h, transparentOutputBytes),
      0,
    ),
    sproutJoinSplits: t.sproutJoinSplits,
    saplingSpends: t.saplingSpends,
    saplingOutputs: t.saplingOutputs,
    orchardActions: t.orchardActions,
    ironwoodActions: t.ironwoodActions,
  };
}

export function capturedActions(t: CapturedTx): number {
  return zip317LogicalActions(capturedTerms(t));
}

/** What the index stores about the same transaction: counts and node script types, no bytes. */
export function indexedShape(t: CapturedTx): IndexedTxShape {
  const out = t.outputScriptBytes;
  const p2pkh = countOf(out.pubkeyhash);
  const p2sh = countOf(out.scripthash);
  const all = Object.values(out).reduce((s, h) => s + countOf(h), 0);
  return {
    version: t.version,
    overwintered: overwinteredAt("mainnet", t.height),
    sizeBytes: t.size,
    transparentInputs: countOf(t.inputScriptSigBytes),
    outputsP2pkh: p2pkh,
    outputsP2sh: p2sh,
    outputsOther: all - p2pkh - p2sh,
    sproutJoinSplits: t.sproutJoinSplits,
    saplingSpends: t.saplingSpends,
    saplingOutputs: t.saplingOutputs,
    orchardActions: t.orchardActions,
    ironwoodActions: t.ironwoodActions,
  };
}
