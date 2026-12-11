import { describe, expect, it } from "vitest";
import { CborError, MAX_CBOR_BYTES, decodeCbor } from "../cbor";

const hex = (s: string) => Uint8Array.from(Buffer.from(s.replace(/\s/g, ""), "hex"));

describe("decodeCbor", () => {
  it("reads the RFC 8949 appendix values this decoder supports", () => {
    expect(decodeCbor(hex("00"))).toBe(0);
    expect(decodeCbor(hex("1903e8"))).toBe(1000);
    expect(decodeCbor(hex("1b000000e8d4a51000"))).toBe(1_000_000_000_000);
    expect(decodeCbor(hex("1bffffffffffffffff"))).toBe(18446744073709551615n);
    expect(decodeCbor(hex("3863"))).toBe(-100);
    expect(decodeCbor(hex("6449455446"))).toBe("IETF");
    expect(decodeCbor(hex("4401020304"))).toEqual(Uint8Array.of(1, 2, 3, 4));
    expect(decodeCbor(hex("f6"))).toBeNull();
    expect(decodeCbor(hex("83010203"))).toEqual([1, 2, 3]);
  });

  it("reads indefinite maps, arrays and strings", () => {
    expect(decodeCbor(hex("bf61610161629f0203ffff"))).toEqual(
      new Map<string, unknown>([
        ["a", 1],
        ["b", [2, 3]],
      ]),
    );
    expect(decodeCbor(hex("5f42010243030405ff"))).toEqual(Uint8Array.of(1, 2, 3, 4, 5));
    expect(decodeCbor(hex("7f657374726561646d696e67ff"))).toBe("streaming");
  });

  it("refuses what a strict reader must", () => {
    const refuse = (s: string) => expect(() => decodeCbor(hex(s))).toThrow(CborError);
    refuse("a2616101616102"); // duplicate key
    refuse("0000"); // trailing bytes
    refuse("8301"); // truncated array
    refuse("5a7fffffff"); // a length beyond the document
    refuse("c074323031332d30332d32315432303a30343a30305a"); // a tag
    refuse("f93c00"); // a float
    refuse("a1f601"); // a null key
    refuse("ff"); // a bare break
    refuse("62c328"); // invalid UTF-8
    refuse("5f4101610261ff"); // a text chunk inside a byte string
    refuse("81".repeat(40) + "00"); // nested too deeply
  });

  it("refuses an oversized document before reading it", () => {
    expect(() => decodeCbor(new Uint8Array(MAX_CBOR_BYTES + 1))).toThrow(/too large/);
  });
});
