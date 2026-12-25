import { expect, it } from "vitest";
import type { CrossChainTransfer } from "@/domain";
import { storableTransfers } from "../storable-transfers";

const NOW = 1_790_000_000;
const at = (id: string, timestamp: number) =>
  ({
    id: `maya-${id}`,
    timestamp,
    counterpartChain: "BTC",
    counterpartAsset: "BTC",
    counterpartAddress: null,
    counterpartTxHash: null,
    zcashTxid: null,
    zcashAddress: null,
    zecAmountZat: 1,
  }) as CrossChainTransfer;

it("keeps one transfer per id, dated between Zcash's launch and now", () => {
  const kept = storableTransfers(
    [
      at("ok", NOW - 5),
      at("ok", NOW - 9),
      at("skewed", NOW + 60),
      at("far0future", 8_000_000_000_000),
      at("before0zcash", 1_000),
      at("no0date", Number.NaN),
      at("fraction", NOW - 0.5),
    ],
    NOW,
  );
  expect(kept.map((t) => [t.id, t.timestamp])).toEqual([
    ["maya-ok", NOW - 5],
    ["maya-skewed", NOW + 60],
  ]);
});

it("drops a row a page could not use, and cleans the text of the rest", () => {
  const row = (over: Partial<CrossChainTransfer>) => ({ ...at("a", NOW - 5), ...over });
  const kept = (over: Partial<CrossChainTransfer>) => storableTransfers([row(over)], NOW)[0];
  expect(kept({ id: "maya-../x" })).toBeUndefined();
  expect(kept({ counterpartChain: "BTC\nX" })).toBeUndefined();
  expect(kept({ zecAmountZat: 1.5 })).toBeUndefined();
  expect(kept({ zecAmountZat: 2 ** 60 })).toBeUndefined();
  expect(kept({ counterpartAsset: "SOL\u202e asset" })?.counterpartAsset).toBe("SOL asset");
  expect(kept({ counterpartAddress: "addr with space" })?.counterpartAddress).toBe(
    "addr with space",
  );
  expect(kept({ zcashAddress: "t1/../../x" })?.zcashAddress).toBeNull();
  // An address in no form we know is counted as such elsewhere, so it stays.
  expect(kept({ zcashAddress: "tex1abc" })?.zcashAddress).toBe("tex1abc");
});
