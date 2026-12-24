import { expect, it } from "vitest";
import type { CrossChainTransfer } from "@/domain";
import { storableTransfers } from "../storable-transfers";

const NOW = 1_790_000_000;
const at = (id: string, timestamp: number) => ({ id, timestamp }) as CrossChainTransfer;

it("keeps one transfer per id, dated between Zcash's launch and now", () => {
  const kept = storableTransfers(
    [
      at("ok", NOW - 5),
      at("ok", NOW - 9),
      at("skewed", NOW + 60),
      at("far-future", 8_000_000_000_000),
      at("before-zcash", 1_000),
      at("no-date", Number.NaN),
      at("fraction", NOW - 0.5),
    ],
    NOW,
  );
  expect(kept.map((t) => [t.id, t.timestamp])).toEqual([
    ["ok", NOW - 5],
    ["skewed", NOW + 60],
  ]);
});
