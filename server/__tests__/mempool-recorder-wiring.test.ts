import { afterEach, expect, it, vi } from "vitest";
import type { MempoolRecorderDeps } from "../mempool-recorder";

/**
 * How long the API keeps the transactions that left our mempool. Mainnet's waits are read from those
 * rows and nothing could bring them back, so there it must never be told to drop one.
 */

const made: MempoolRecorderDeps[] = [];
vi.mock("../mempool-recorder", () => ({
  MempoolRecorder: class {
    constructor(deps: MempoolRecorderDeps) {
      made.push(deps);
    }
    start() {}
  },
  PostgresMempoolStore: class {},
  mempoolRecorderPool: () => ({ on: () => undefined }),
}));
afterEach(() => vi.unstubAllEnvs());

it.each([
  ["mainnet", undefined],
  ["", undefined],
  ["testnet", 86_400],
])(
  "on network %j keeps departed transactions for %s seconds",
  async (network, seconds) => {
    vi.resetModules();
    vi.stubEnv("ZCASH_NETWORK", network);
    vi.stubEnv("EXPLORER_API_TOKEN", "not-a-token-only-a-test-value-0123456789");
    const { startMempoolRecorder } = await import("../app/jobs");
    startMempoolRecorder("postgres://127.0.0.1:1/none", "http://127.0.0.1:1", () => undefined);
    expect(made.at(-1)).toHaveProperty("keepGoneSec", seconds);
  },
  30_000,
);
