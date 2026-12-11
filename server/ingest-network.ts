import type { UpgradeNetwork } from "@/domain";
import { parseNetworkEnv } from "./entrypoint";
import type { IngestCheckPolicy } from "./ingest-checks";

/**
 * Which chain an ingest process (the follower, the backfiller) is writing, and what a failed
 * ingest check does there.
 *
 * Asked of the node itself (`getblockchaininfo.chain`), because the follower's environment has
 * never needed a network flag: a guessed "mainnet" on the testnet follower would turn its checks
 * into log lines. `ZCASH_NETWORK`, when set, must agree, or the process refuses to start.
 *
 * Testnet stops on a failed check: a wrong figure there is worth a stall while NU8's shapes are
 * new. Mainnet logs it (with FAILED, which the operator's log monitor raises) and keeps
 * ingesting: the mainnet follower is never stopped by a check that a shape we have not seen could
 * trip.
 */
export async function ingestNetwork(rpc: {
  getBlockchainInfo(): Promise<{ chain?: string }>;
}): Promise<{ network: UpgradeNetwork; checkPolicy: IngestCheckPolicy }> {
  const chain = (await rpc.getBlockchainInfo()).chain;
  const fromNode: UpgradeNetwork | null =
    chain === "main" ? "mainnet" : chain === "test" ? "testnet" : null;
  const configured = process.env.ZCASH_NETWORK ? parseNetworkEnv() : null;
  if (fromNode !== null && configured !== null && fromNode !== configured) {
    throw new Error(
      `the node is on ${fromNode} but ZCASH_NETWORK says ${configured} — refusing to ingest`,
    );
  }
  const network = fromNode ?? configured ?? "mainnet";
  return { network, checkPolicy: network === "testnet" ? "throw" : "log" };
}

/**
 * `ingestNetwork`, retried while the node cannot answer, so a follower started during a node
 * restart waits for it as its follow loop would, instead of exiting. A disagreement with
 * `ZCASH_NETWORK` is not retried.
 */
export async function ingestNetworkWhenReachable(
  rpc: { getBlockchainInfo(): Promise<{ chain?: string }> },
  log: (message: string) => void,
  retryMs = 10_000,
): Promise<{ network: UpgradeNetwork; checkPolicy: IngestCheckPolicy }> {
  for (;;) {
    try {
      return await ingestNetwork(rpc);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("refusing to ingest")) throw error;
      log(`network read failed, retrying: ${message}`);
      await new Promise((resolve) => setTimeout(resolve, retryMs));
    }
  }
}
