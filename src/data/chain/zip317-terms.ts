import { transparentInputBytes, transparentOutputBytes, type Zip317Terms } from "@/domain";
import type { RpcTransaction } from "./rpc-types";

/**
 * ZIP 317's terms read off a verbose `getrawtransaction` body, or null when one is unknowable
 * from it: a coinbase (never in a mempool and priced by no fee), or a transparent script whose
 * bytes the response did not carry. Never a guessed script length: a wrong size is a wrong action
 * count, stored as if measured.
 *
 * Also null for a v7 transaction (NU8) and for anything carrying post-quantum transparent inputs
 * or outputs: a v7 legacy input carries a sighash record the v5 layout below does not count, and
 * a PQ input's script is not in the verbose body. Unmeasured until the v7 layout is verified
 * against node bytes.
 */
export function zip317TermsOfRpc(tx: RpcTransaction): Zip317Terms | null {
  if (tx.version >= 7 || tx.pqvin !== undefined || tx.pqvout !== undefined) return null;
  let inputBytes = 0;
  for (const vin of tx.vin) {
    if (vin.coinbase !== undefined) return null;
    const len = hexBytes(vin.scriptSig?.hex);
    if (len === null) return null;
    inputBytes += transparentInputBytes(len);
  }
  let outputBytes = 0;
  for (const vout of tx.vout) {
    const len = hexBytes(vout.scriptPubKey.hex);
    if (len === null) return null;
    outputBytes += transparentOutputBytes(len);
  }
  return {
    transparentInputBytes: inputBytes,
    transparentOutputBytes: outputBytes,
    sproutJoinSplits: tx.vjoinsplit?.length ?? 0,
    saplingSpends: tx.vShieldedSpend?.length ?? 0,
    saplingOutputs: tx.vShieldedOutput?.length ?? 0,
    orchardActions: tx.orchard?.actions?.length ?? 0,
    ironwoodActions: tx.ironwood?.actions?.length ?? 0,
  };
}

/** A hex string's byte length; null when absent or not hex. An empty script is 0 bytes. */
function hexBytes(hex: string | undefined): number | null {
  if (typeof hex !== "string" || hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) return null;
  return hex.length / 2;
}
