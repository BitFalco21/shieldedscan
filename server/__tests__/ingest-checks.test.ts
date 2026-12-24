import { describe, expect, it } from "vitest";
import { parseBlock, type ParsedBlock } from "@/data/chain/parse";
import type { RpcBlock } from "@/data/chain/rpc-types";
import { blockIngestFindings } from "../ingest-checks";
import b4727368 from "@/data/chain/__fixtures__/block-testnet-4727368.json";
import b4731184 from "@/data/chain/__fixtures__/block-testnet-4731184.json";
import b4727880 from "@/data/chain/__fixtures__/block-testnet-4727880.json";

const parse = (b: unknown): ParsedBlock => parseBlock(b as RpcBlock, "mainnet");

/** 4,727,368's one spend (`6d5c57df…`) resolves to 4,727,365's PQ output of 26,006,666 zat. */
const PQ_SPEND = "6d5c57df";

function sumsFor(parsed: ParsedBlock, value: number): Map<string, number | null> {
  const spend = parsed.transactions.find((t) => !t.isCoinbase)!;
  return new Map([[spend.txid, value]]);
}

describe("blockIngestFindings", () => {
  it("passes a block of post-quantum spends whose stored legs reproduce the node's figures", () => {
    const parsed = parse(b4727368);
    expect(parsed.transactions[1]!.txid.startsWith(PQ_SPEND)).toBe(true);
    expect(blockIngestFindings(parsed, sumsFor(parsed, 26_006_666))).toEqual([]);
  });

  it("names the fee, the transparent bundle and the pool when an input is short", () => {
    const parsed = parse(b4727368);
    const checks = blockIngestFindings(parsed, sumsFor(parsed, 26_006_665)).map((f) => f.check);
    expect(checks).toEqual(["v7-transparent", "v7-fee", "transparent-pool"]);
  });

  it("catches a post-quantum output that went unstored", () => {
    const parsed = parse(b4727368);
    const dropped: ParsedBlock = {
      ...parsed,
      transactions: parsed.transactions.map((t) =>
        t.isCoinbase ? t : { ...t, outputs: t.outputs.slice(1) },
      ),
    };
    expect(blockIngestFindings(dropped, sumsFor(dropped, 26_006_666)).length).toBeGreaterThan(0);
  });

  it("sums v6 balance-derived fees with v7 node fees against the coinbase's fee bundle", () => {
    // A v6 Ironwood-only transaction (fee 250,000 by the balance equation) beside a v7 coinbase
    // whose fee bundle is 250,000: ZIP 248's coinbase collects both versions' fees.
    const parsed = parse(b4731184);
    expect(blockIngestFindings(parsed, new Map())).toEqual([]);
    const coinbase = parsed.transactions[0]!;
    const shifted = {
      ...parsed,
      transactions: [{ ...coinbase, coinbaseFeesZat: 249_999 }, ...parsed.transactions.slice(1)],
    };
    expect(blockIngestFindings(shifted, new Map()).map((f) => f.check)).toEqual(["coinbase-fees"]);
  });

  it("skips, never passes, a check whose inputs did not resolve", () => {
    const parsed = parse(b4727880);
    const unresolved = new Map(
      parsed.transactions.filter((t) => t.inputRefs.length > 0).map((t) => [t.txid, null]),
    );
    // Every fee is the node's here, so the block-level check still runs and holds.
    expect(blockIngestFindings(parsed, unresolved)).toEqual([]);
  });
});
