import { describe, expect, it } from "vitest";
import { pqLockOf } from "../pq-address";
import { DecodeBudget, parseWatch, WatchError } from "../stream/watch-command";
import { V1_STREAM_LIMITS } from "../v1/descriptor";
import { base58checkEncode } from "@/domain/encoding/base58check";

/** What a client may ask to watch, and what it is told when it may not. */

const t1 = (n: number, version = [0x1c, 0xb8]) =>
  base58checkEncode(
    Uint8Array.from([...version, ...new Array<number>(18).fill(7), n >> 8, n & 255]),
  );
const T1 = t1(1);
const T3 = t1(1, [0x1c, 0xbd]);
const TU =
  "tu1p8asl6jmwygq5uxklyuwunnv83fxrntnvxy2w32c6m665nepqp5rs8ttezzv4f2emkkthn3jylg98n2lfvkl37rk";
const HASH = "ab".repeat(32);

const parse = (message: unknown, known = new Map<string, string>(), seconds = 1) =>
  parseWatch(
    typeof message === "string" ? message : JSON.stringify(message),
    known,
    new DecodeBudget(() => seconds),
  );
const refused = (message: unknown) => {
  try {
    parse(message);
  } catch (error) {
    if (error instanceof WatchError) return error.event;
    throw error;
  }
  throw new Error("accepted");
};

describe("a watch command", () => {
  it("takes both kinds of transparent address, and a post-quantum one by its lock", () => {
    expect(T1).toMatch(/^t1/);
    expect(T3).toMatch(/^t3/);
    const { names, after, ref } = parse({ watch: [T1, T3, TU] });
    expect([...names]).toEqual([
      [T1, T1],
      [T3, T3],
      [pqLockOf(TU), TU],
    ]);
    expect([after, ref]).toEqual([null, null]);
  });

  it("takes a block to continue after and a number to answer with, and an empty list", () => {
    const after = { height: 3_732_000, hash: HASH.toUpperCase() };
    expect(parse({ watch: [], after, ref: 0 })).toEqual({
      names: new Map(),
      after: { height: 3_732_000, hash: HASH },
      ref: 0,
    });
  });

  it("refuses a mistyped address, which would otherwise be watched for ever in silence", () => {
    const typo = T1.replace(/.$/, (c) => (c === "x" ? "y" : "x"));
    expect(refused({ watch: [T3, typo], ref: 7 })).toEqual({
      ref: 7,
      code: "invalid_address",
      message:
        "entry 2 of the list is not a transparent mainnet address (t1, t3) or a post-quantum one (tu1)",
    });
  });

  it.each([
    ["testnet", t1(1, [0x1d, 0x25])],
    ["another version", t1(1, [0x00, 0x00])],
    ["Sapling", `zs1${"q".repeat(75)}`],
    ["unified", `u1${"q".repeat(100)}`],
    ["a viewing key", `uview1${"q".repeat(200)}`],
    ["a broken tu1", TU.replace(/.$/, "q")],
    ["a very long tu1", `tu1${"q".repeat(30_000)}`],
    ["empty", ""],
    ["padded", ` ${T1}`],
  ])("refuses %s", (_what, address) => {
    expect(refused({ watch: [address] }).code).toBe("invalid_address");
  });

  it("refuses one address twice: only one of the two would be heard of", () => {
    expect(refused({ watch: [T1, T3, T1] })).toMatchObject({
      code: "duplicate_address",
      message: "entries 1 and 3 are the same address",
    });
    expect(refused({ watch: [TU, TU] }).code).toBe("duplicate_address");
  });

  it("refuses more addresses than the limits say", () => {
    const { addresses, postQuantum } = V1_STREAM_LIMITS.watching;
    const list = (count: number) => Array.from({ length: count }, (_, i) => t1(i));
    expect(parse({ watch: list(addresses) }).names.size).toBe(addresses);
    expect(refused({ watch: list(addresses + 1) }).code).toBe("too_many_addresses");
    const many = Array.from({ length: postQuantum + 1 }, () => TU);
    expect(refused({ watch: many }).code).toBe("too_many_addresses");
  });

  it("bounds the decoding of post-quantum addresses over every client, not of ones it knows", () => {
    const budget = new DecodeBudget(() => 1);
    // What cannot be an address costs nothing, or anyone could use up everyone's share with it.
    for (let i = 0; i < 60; i += 1) {
      const junk = Array.from({ length: 10 }, (_, n) => `tu1x${n}`);
      expect(() => parseWatch(JSON.stringify({ watch: junk }), new Map(), budget)).toThrow(
        /entry 1/,
      );
    }
    const ask = (known = new Map<string, string>()) =>
      parseWatch(JSON.stringify({ watch: [TU] }), known, budget);
    for (let i = 0; i < DecodeBudget.PER_SECOND; i += 1) ask();
    expect(() => ask()).toThrow(/retry shortly/);
    expect(ask(new Map([[pqLockOf(TU)!, TU]])).names.size).toBe(1);
    expect(parseWatch(JSON.stringify({ watch: [T1] }), new Map(), budget).names.size).toBe(1);
  });

  it.each([
    ["not JSON", "watch me"],
    ["a list", [T1]],
    ["null", "null"],
    ["no list", {}],
    ["a string for the list", { watch: T1 }],
    ["a number in the list", { watch: [1] }],
    ["an unknown key", { watch: [], since: 1 }],
    ["a height alone", { watch: [], after: { height: 1 } }],
    ["a short hash", { watch: [], after: { height: 1, hash: "ab" } }],
    ["a height that is none", { watch: [], after: { height: -1, hash: HASH } }],
    ["a ref that is no number", { watch: [], ref: "1" }],
    ["a ref that is a fraction", { watch: [], ref: 1.5 }],
  ])("refuses %s", (_what, message) => {
    expect(refused(message).code).toBe("invalid_message");
  });

  it("never repeats what was sent", () => {
    const secret = `uview1${"s3cret".repeat(20)}`;
    for (const message of [
      secret,
      { watch: [secret] },
      { watch: [], [secret]: 1 },
      { watch: secret },
      { watch: [], ref: secret },
      { watch: [], after: { height: 1, hash: secret } },
    ]) {
      expect(JSON.stringify(refused(message))).not.toContain("s3cret");
    }
  });
});
