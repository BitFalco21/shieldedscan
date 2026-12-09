import { describe, expect, it } from "vitest";
import { zip317ConventionalFeeZat, zip317LogicalActions } from "@/domain";
import type { RpcBlock, RpcTransaction } from "../rpc-types";
import { zip317TermsOfRpc } from "../zip317-terms";
import block3426970 from "../__fixtures__/block-3426970.json";
import block3428150 from "../__fixtures__/block-3428150.json";

const block = block3428150 as unknown as RpcBlock;

/** A transparent transaction shaped as `getrawtransaction 1` returns it, scripts included. */
function transparent(scriptSigs: string[], outputs: string[]): RpcTransaction {
  return {
    txid: "aa".repeat(32),
    size: 0,
    version: 5,
    locktime: 0,
    expiryheight: 0,
    vin: scriptSigs.map((hex) => ({
      txid: "bb".repeat(32),
      vout: 0,
      sequence: 0,
      scriptSig: { hex },
    })),
    vout: outputs.map((hex, n) => ({ n, valueZat: 1, scriptPubKey: { type: "pubkeyhash", hex } })),
    vjoinsplit: [],
    vShieldedSpend: [],
    vShieldedOutput: [],
    valueBalanceZat: 0,
    orchard: { actions: [], valueBalanceZat: 0 },
  };
}

describe("ZIP 317 terms from a transaction body", () => {
  it("matches the fees the captured Orchard → Ironwood migrations paid", () => {
    // Each migration's fee is its Orchard balance plus its Ironwood balance (RPC signs).
    for (const tx of block.tx.slice(1)) {
      const terms = zip317TermsOfRpc(tx);
      expect(terms).not.toBeNull();
      const paid = tx.orchard.valueBalanceZat + (tx.ironwood?.valueBalanceZat ?? 0);
      expect(zip317ConventionalFeeZat(zip317LogicalActions(terms!))).toBe(paid);
    }
    const six = block.tx.find((t) => t.orchard.actions.length === 4)!;
    expect(zip317LogicalActions(zip317TermsOfRpc(six)!)).toBe(6);
  });

  it("reads a captured transparent transaction's scripts", () => {
    const tx = (block3426970 as unknown as RpcBlock).tx.find((t) =>
      t.txid.startsWith("9ff3614d00"),
    )!;
    // One P2PKH input (107-byte scriptSig), two P2PKH outputs.
    expect(zip317TermsOfRpc(tx)).toMatchObject({
      transparentInputBytes: 148,
      transparentOutputBytes: 68,
    });
    expect(zip317LogicalActions(zip317TermsOfRpc(tx)!)).toBe(2);
  });

  it("reads transparent bytes from the script hex", () => {
    const tx = transparent(["00".repeat(107)], ["76".repeat(25), "76".repeat(25)]);
    expect(zip317TermsOfRpc(tx)).toMatchObject({
      transparentInputBytes: 148,
      transparentOutputBytes: 68,
    });
    expect(zip317LogicalActions(zip317TermsOfRpc(tx)!)).toBe(2);
  });

  it("is unknown when a script is missing, never a guessed length", () => {
    const tx = transparent(["00".repeat(107)], ["76".repeat(25)]);
    delete tx.vin[0]!.scriptSig;
    expect(zip317TermsOfRpc(tx)).toBeNull();
    const out = transparent([], ["76".repeat(25)]);
    delete out.vout[0]!.scriptPubKey.hex;
    expect(zip317TermsOfRpc(out)).toBeNull();
    // A coinbase is priced by no fee.
    expect(zip317TermsOfRpc(block.tx[0]!)).toBeNull();
  });
});
