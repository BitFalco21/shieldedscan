import { afterEach, describe, expect, it, vi } from "vitest";
import {
  configuredIngestNetwork,
  ingestNetworkOf,
  ingestNetworkWhenReachable,
} from "../ingest-network";

const node = (chain: string | undefined) => ({
  getBlockchainInfo: vi.fn(async () => ({ chain })),
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("configuredIngestNetwork", () => {
  it("is null when unset or empty: the node's chain decides", () => {
    expect(configuredIngestNetwork(undefined)).toBeNull();
    expect(configuredIngestNetwork("")).toBeNull();
    expect(configuredIngestNetwork("testnet")).toBe("testnet");
    expect(configuredIngestNetwork("mainnet")).toBe("mainnet");
  });

  it("throws on a value that names neither network", () => {
    expect(() => configuredIngestNetwork("tesnet")).toThrow(/refusing to start/);
  });
});

describe("ingestNetworkOf", () => {
  it("follows the node, stops testnet and logs mainnet", () => {
    expect(ingestNetworkOf("test", null)).toEqual({ network: "testnet", checkPolicy: "throw" });
    expect(ingestNetworkOf("main", null)).toEqual({ network: "mainnet", checkPolicy: "log" });
    expect(ingestNetworkOf(undefined, "testnet").network).toBe("testnet");
    expect(ingestNetworkOf(undefined, null).checkPolicy).toBe("log");
  });

  it("refuses a node on the other network", () => {
    expect(() => ingestNetworkOf("main", "testnet")).toThrow(/refusing to ingest/);
  });
});

describe("ingestNetworkWhenReachable", () => {
  it("fails at once on a malformed ZCASH_NETWORK, before asking the node", async () => {
    vi.stubEnv("ZCASH_NETWORK", "tesnet");
    const rpc = node("test");
    const log = vi.fn();
    await expect(ingestNetworkWhenReachable(rpc, log)).rejects.toThrow(/refusing to start/);
    expect(rpc.getBlockchainInfo).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("uses the node's chain when ZCASH_NETWORK is unset", async () => {
    vi.stubEnv("ZCASH_NETWORK", "");
    await expect(ingestNetworkWhenReachable(node("test"), vi.fn())).resolves.toEqual({
      network: "testnet",
      checkPolicy: "throw",
    });
  });

  it("retries only the node read, then refuses a disagreement", async () => {
    let calls = 0;
    const rpc = {
      getBlockchainInfo: async () => {
        calls += 1;
        if (calls === 1) throw new Error("node down");
        return { chain: "main" };
      },
    };
    const log = vi.fn();
    await expect(ingestNetworkWhenReachable(rpc, log, "testnet", 1)).rejects.toThrow(
      /refusing to ingest/,
    );
    expect(calls).toBe(2);
    expect(log).toHaveBeenCalledTimes(1);
  });
});
