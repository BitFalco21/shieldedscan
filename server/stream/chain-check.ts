import type { UpgradeNetwork } from "@/domain";
import type { StreamReader } from "./reader";

/** Block 1 of each chain, as our nodes give it. */
export const FIRST_BLOCK: Record<UpgradeNetwork, string> = {
  mainnet: "0007bc227e1c57a4a70e237cad00e7b7ce565155ab49166bc57397a26d339283",
  testnet: "025579869bcf52a989337342f5f57a84f3a28b968f7d6a8307902b065a668d23",
};

/**
 * Whether the database holds this chain, asked until it answers: the other chain's blocks under this
 * one's name would be the worst answer there is. An index that starts later holds no block 1, and so
 * nothing to tell its chain by; it passes.
 */
export async function holdsChain(
  reader: Pick<StreamReader, "firstBlock">,
  network: UpgradeNetwork,
  report: (message: string) => void,
  retryMs = 2_000,
): Promise<boolean> {
  for (;;) {
    const first = await reader.firstBlock().catch(() => undefined);
    if (first === null || first === FIRST_BLOCK[network]) return true;
    if (first !== undefined) {
      report(`the database does not hold ${network}: refusing to start`);
      return false;
    }
    report("the first block cannot be read yet");
    await new Promise((resolve) => setTimeout(resolve, retryMs));
  }
}
