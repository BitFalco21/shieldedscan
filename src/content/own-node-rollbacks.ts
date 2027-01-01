import { OWN_NODE_ROLLBACKS } from "@/domain";
import { formatCount } from "@/lib/format";
import { network } from "@/lib/network";

/** What a page says beside reorg figures that leave a rollback out: none on mainnet, one on testnet. */
export const OWN_NODE_ROLLBACK_NOTES: readonly string[] = OWN_NODE_ROLLBACKS.filter(
  (r) => r.network === network,
).map(
  (r) =>
    `One rollback is left out here: after ${r.upgrade} activated at block ${formatCount(r.height)}, our own node kept following ${formatCount(r.depth)} blocks that the network's new rules refuse.`,
);
