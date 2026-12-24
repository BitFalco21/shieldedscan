import { expect, it } from "vitest";
import { memoTargetAsset } from "@/data/crosschain/memo";
import { parseBlockId, parseLightdInfo } from "../status-collector/protobuf";

/** One length-delimited protobuf field. */
const field = (n: number, bytes: Buffer): Buffer => {
  const len: number[] = [];
  for (let v = bytes.length; ; v >>= 7) {
    if (v < 128) {
      len.push(v);
      break;
    }
    len.push((v & 127) | 128);
  }
  return Buffer.concat([Buffer.from([(n << 3) | 2, ...len]), bytes]);
};

it("keeps a bounded name, and a hash only when it is one", () => {
  expect(parseLightdInfo(field(1, Buffer.alloc(100_000, 97))).version).toHaveLength(256);
  expect(parseBlockId(field(2, Buffer.alloc(32, 1))).hash).toHaveLength(64);
  expect(parseBlockId(field(2, Buffer.alloc(100_000, 1))).hash).toBeNull();
});

it("resolves no asset from an inherited property name in a memo", () => {
  expect(memoTargetAsset("=:constructor:addr", "maya")).toBeNull();
});
