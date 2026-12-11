import type { UpgradeNetwork } from "@/domain";
import { parseNetworkEnv } from "./entrypoint";
import type { IngestCheckPolicy } from "./ingest-checks";

/**
 * The network `ZCASH_NETWORK` names for an ingest process, read once at start: null when unset,
 * which means "use the node's chain". A value that is neither network throws here, before any
 * node read, so a typo stops the process with a clear message instead of a retry loop.
 */
export function configuredIngestNetwork(
  raw: string | undefined = process.env.ZCASH_NETWORK,
): UpgradeNetwork | null {
  return raw === undefined || raw === "" ? null : parseNetworkEnv(raw);
}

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
export function ingestNetworkOf(
  chain: string | undefined,
  configured: UpgradeNetwork | null,
): { network: UpgradeNetwork; checkPolicy: IngestCheckPolicy } {
  const fromNode: UpgradeNetwork | null =
    chain === "main" ? "mainnet" : chain === "test" ? "testnet" : null;
  if (fromNode !== null && configured !== null && fromNode !== configured) {
    throw new Error(
      `the node is on ${fromNode} but ZCASH_NETWORK says ${configured} — refusing to ingest`,
    );
  }
  const network = fromNode ?? configured ?? "mainnet";
  return { network, checkPolicy: network === "testnet" ? "throw" : "log" };
}

/**
 * `ingestNetworkOf`, with the node read retried while the node cannot answer, so a follower
 * started during a node restart waits for it as its follow loop would, instead of exiting. Only
 * the node read is retried: a malformed `ZCASH_NETWORK` (read before the loop) and a disagreement
 * with it are not.
 */
export async function ingestNetworkWhenReachable(
  rpc: { getBlockchainInfo(): Promise<{ chain?: string }> },
  log: (message: string) => void,
  configured: UpgradeNetwork | null = configuredIngestNetwork(),
  retryMs = 10_000,
): Promise<{ network: UpgradeNetwork; checkPolicy: IngestCheckPolicy }> {
  for (;;) {
    let chain: string | undefined;
    try {
      chain = (await rpc.getBlockchainInfo()).chain;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log(`network read failed, retrying: ${message}`);
      await new Promise((resolve) => setTimeout(resolve, retryMs));
      continue;
    }
    return ingestNetworkOf(chain, configured);
  }
}
