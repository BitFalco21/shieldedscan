import { describe, expect, it } from "vitest";
import { hubLookupConfigured, hubUrlFromEnv } from "../hub-config";

describe("ZERO_INDEXER_HUB_URL", () => {
  it("is off when empty: there is no default hub", () => {
    expect(hubUrlFromEnv({})).toEqual({ off: true });
    expect(hubUrlFromEnv({ ZERO_INDEXER_HUB_URL: "  " })).toEqual({ off: true });
  });

  it("is mainnet only", () => {
    const url = "https://hub.example";
    expect(hubUrlFromEnv({ ZERO_INDEXER_HUB_URL: url })).toEqual({ url });
    expect(hubUrlFromEnv({ ZERO_INDEXER_HUB_URL: url, ZCASH_NETWORK: "mainnet" })).toEqual({ url });
    expect(hubUrlFromEnv({ ZERO_INDEXER_HUB_URL: url, ZCASH_NETWORK: "testnet" })).toEqual({
      off: true,
    });
    expect(hubLookupConfigured({ ZERO_INDEXER_HUB_URL: url, ZCASH_NETWORK: "testnet" })).toBe(
      false,
    );
  });

  it("is off with the other internet sources", () => {
    expect(
      hubUrlFromEnv({ ZERO_INDEXER_HUB_URL: "https://hub.example", EXTERNAL_SOURCES: "0" }),
    ).toEqual({ off: true });
  });

  it("accepts only an https URL, trimmed of a trailing slash", () => {
    expect(hubUrlFromEnv({ ZERO_INDEXER_HUB_URL: "https://hub.example/zi/" })).toEqual({
      url: "https://hub.example/zi",
    });
    for (const bad of ["http://hub.example", "hub.example", "https://hub.example/?a=1"]) {
      expect(hubUrlFromEnv({ ZERO_INDEXER_HUB_URL: bad })).toHaveProperty("invalid");
    }
  });
});
