import { computeFeeZat, type ParsedBlock } from "@/data/chain/parse";

/**
 * Checks run on a block after its inputs are resolved and before its transaction commits, each a
 * fact the node states that our stored rows must reproduce:
 *
 *  - a v7 transaction's fee (ZIP 248's fee bundle) equals the balance equation over the inputs and
 *    outputs we stored, post-quantum ones included;
 *  - a v7 transaction's transparent bundle equals its stored inputs less its outputs;
 *  - a v7 coinbase's fee bundle equals the block's fees, summed over every other transaction:
 *    the node's own figure for v7 ones and the balance equation's for the v6 ones still mined
 *    after NU8 (ZIP 248 states the coinbase collects both);
 *  - the transparent pool's change equals every stored output less every stored input.
 *
 * Every rule is keyed on a transaction's version or on what the node stated, never on a height:
 * a block that mixes v6 and v7 is checked as exactly what it holds. A check whose input is not
 * known (an input that did not resolve, a node that stated no delta) is skipped, never passed.
 *
 * The last check is the one that would have caught post-quantum outputs going unstored: it holds
 * for every block on every network, so it runs everywhere.
 */

export interface IngestFinding {
  check: "v7-fee" | "v7-transparent" | "coinbase-fees" | "transparent-pool";
  detail: string;
}

/** What a failed check does: stop ingest (testnet), or log it and carry on (mainnet). */
export type IngestCheckPolicy = "throw" | "log";

export class IngestCheckError extends Error {
  constructor(
    readonly height: number,
    readonly findings: readonly IngestFinding[],
  ) {
    super(`block ${height} failed ingest checks: ${describeFindings(findings)}`);
    this.name = "IngestCheckError";
  }
}

export function describeFindings(findings: readonly IngestFinding[]): string {
  return findings.map((f) => `${f.check} ${f.detail}`).join("; ");
}

/**
 * Every finding for one block. `inputSums` maps a txid to the sum of its resolved transparent
 * inputs, or null when any input did not resolve; a transaction with no inputs is absent (its
 * total is 0).
 */
export function blockIngestFindings(
  parsed: ParsedBlock,
  inputSums: ReadonlyMap<string, number | null>,
): IngestFinding[] {
  const findings: IngestFinding[] = [];
  let poolIn: number | null = 0;
  let poolOut = 0;
  let blockFees: number | null = 0;
  let coinbaseFees: number | null = null;

  for (const tx of parsed.transactions) {
    const inZat = inputSums.has(tx.txid) ? (inputSums.get(tx.txid) ?? null) : 0;
    const outZat = tx.outputs.reduce((sum, o) => sum + o.valueZat, 0);
    poolOut += outZat;
    poolIn = poolIn === null || inZat === null ? null : poolIn + inZat;

    if (
      tx.transparentDeltaZat !== null &&
      inZat !== null &&
      inZat - outZat !== tx.transparentDeltaZat
    ) {
      findings.push({
        check: "v7-transparent",
        detail: `${tx.txid} stored in-out ${inZat - outZat}, node ${tx.transparentDeltaZat}`,
      });
    }

    if (tx.isCoinbase) {
      coinbaseFees = tx.coinbaseFeesZat;
      continue;
    }
    const balanceFee = computeFeeZat(tx, inZat);
    if (tx.nodeFeeZat !== null && balanceFee !== null && balanceFee !== tx.nodeFeeZat) {
      findings.push({
        check: "v7-fee",
        detail: `${tx.txid} balance ${balanceFee}, node ${tx.nodeFeeZat}`,
      });
    }
    const fee = tx.nodeFeeZat ?? balanceFee;
    blockFees = blockFees === null || fee === null ? null : blockFees + fee;
  }

  if (coinbaseFees !== null && blockFees !== null && blockFees !== coinbaseFees) {
    findings.push({
      check: "coinbase-fees",
      detail: `transactions ${blockFees}, coinbase fee bundle ${coinbaseFees}`,
    });
  }

  const nodeDelta = parsed.rollup.transparentDeltaZat;
  if (nodeDelta !== null && poolIn !== null && poolOut - poolIn !== nodeDelta) {
    findings.push({
      check: "transparent-pool",
      detail: `stored out-in ${poolOut - poolIn}, node ${nodeDelta}`,
    });
  }
  return findings;
}
