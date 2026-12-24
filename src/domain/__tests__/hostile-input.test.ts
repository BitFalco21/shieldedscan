import { describe, expect, it } from "vitest";
import { bech32Encode } from "../encoding/bech32";
import { zeroFilled } from "../plot-resample";
import { decodeUnifiedAddress } from "../unified";
import { readPqInputScript } from "../pq-spend";

describe("input a stranger wrote", () => {
  it("is no unified address when its prefix is an inherited property or its length absurd", () => {
    const data = Array.from({ length: 100 }, (_, i) => i % 32);
    expect(decodeUnifiedAddress(bech32Encode("constructor", data, "bech32m"))).toBeNull();
    const long = bech32Encode("u", new Array<number>(500_000).fill(1), "bech32m");
    expect(decodeUnifiedAddress(long)).toBeNull();
  });

  it("is never hashed when a post-quantum body is longer than any template", () => {
    const body = "00".repeat(60_000);
    const push = `4e60ea0000${body}`;
    expect(readPqInputScript(push, "ab".repeat(32))).toBeNull();
  });

  it("fills no spine up to an impossible date", () => {
    const day = 1_790_035_200;
    expect(zeroFilled({ a: [{ t: day, v: 1 }] }, "day")).not.toBeNull();
    expect(
      zeroFilled(
        {
          a: [
            { t: day, v: 1 },
            { t: day + 86_400 * 70_000_000, v: 1 },
          ],
        },
        "day",
      ),
    ).toBeNull();
  });
});
