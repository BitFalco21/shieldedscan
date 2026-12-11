import { NU7, NU8, type UpgradeNetwork } from "./network-upgrade";

/**
 * Every network upgrade's activation height, per network: the one table the rest of the domain
 * reads (Blossom's spacing change, the shielded-pool chart markers, the Ironwood queries).
 *
 * Heights are consensus facts read from each node's `getblockchaininfo.upgrades` on 2026-12-11
 * and pinned in tests; NU7's and NU8's come from their own records in `network-upgrade.ts`, so
 * there is one copy of each. An activation height never changes once active, so a constant
 * cannot rot. `null` means the upgrade has no height on that network.
 */

export type UpgradeActivationId =
  | "overwinter"
  | "sapling"
  | "blossom"
  | "heartwood"
  | "canopy"
  | "nu5"
  | "nu6"
  | "nu6.1"
  | "nu6.2"
  | "nu6.3"
  | "nu7"
  | "nu8";

export interface UpgradeLink {
  label: string;
  /** A path on this site; a caller drops it where the route does not exist on its network. */
  href: string;
}

export interface UpgradeActivation {
  id: UpgradeActivationId;
  /** The name the node reports in `getblockchaininfo.upgrades`. */
  name: string;
  height: Record<UpgradeNetwork, number | null>;
  /** What the upgrade introduced, in one short sentence, from the committed reference text. */
  summary: string;
  /** At most two pages on this site that say more. */
  links: readonly UpgradeLink[];
}

const SHIELDED: UpgradeLink = { label: "shielded pools", href: "/shielded" };
const HALVING: UpgradeLink = { label: "halving", href: "/halving" };

export const UPGRADE_ACTIVATIONS: readonly UpgradeActivation[] = [
  {
    id: "overwinter",
    name: "Overwinter",
    height: { mainnet: 347_500, testnet: 207_500 },
    summary: "The first network upgrade, also called Network Upgrade Zero (ZIP 201).",
    links: [],
  },
  {
    id: "sapling",
    name: "Sapling",
    height: { mainnet: 419_200, testnet: 280_000 },
    summary: "The Sapling shielded pool.",
    links: [SHIELDED],
  },
  {
    id: "blossom",
    name: "Blossom",
    height: { mainnet: 653_600, testnet: 584_000 },
    summary: "Halved the block target from 150 to 75 seconds (ZIP 208).",
    links: [HALVING],
  },
  {
    id: "heartwood",
    name: "Heartwood",
    height: { mainnet: 903_000, testnet: 903_800 },
    summary: "Shielded coinbase (ZIP 213) and FlyClient (ZIP 221).",
    links: [],
  },
  {
    id: "canopy",
    name: "Canopy",
    height: { mainnet: 1_046_400, testnet: 1_028_500 },
    summary: "Replaced the Founders' Reward with funding streams (ZIP 214).",
    links: [HALVING],
  },
  {
    id: "nu5",
    name: "NU5",
    height: { mainnet: 1_687_104, testnet: 1_842_420 },
    summary: "The Orchard shielded pool, proved with Halo 2 and no trusted setup.",
    links: [SHIELDED],
  },
  {
    id: "nu6",
    name: "NU6",
    height: { mainnet: 2_726_400, testnet: 2_976_000 },
    summary:
      "Directed 8% of the block subsidy to Zcash Community Grants and 12% to a lockbox (ZIP 214).",
    links: [HALVING],
  },
  {
    id: "nu6.1",
    name: "NU6.1",
    height: { mainnet: 3_146_400, testnet: 3_536_500 },
    summary: "ZIP 214's revised funding streams and a one-time payout from the lockbox (ZIP 271).",
    links: [],
  },
  {
    id: "nu6.2",
    name: "NU6.2",
    height: { mainnet: 3_364_600, testnet: 4_052_000 },
    summary: "Re-enabled Orchard with a corrected circuit (ZIP 257).",
    links: [],
  },
  {
    id: "nu6.3",
    name: "NU6.3",
    height: { mainnet: 3_428_143, testnet: 4_134_000 },
    summary: "The Ironwood shielded pool.",
    links: [SHIELDED],
  },
  {
    id: "nu7",
    name: NU7.name,
    height: NU7.activationHeight,
    summary: "25-second blocks (ZIP 218) and 60% of fees removed from circulation (ZIP 235).",
    links: [{ label: "upgrade", href: "/network/upgrade" }, HALVING],
  },
  {
    id: "nu8",
    name: NU8.name,
    height: NU8.activationHeight,
    summary:
      "Post-quantum transparent spends (Bonsai), version 7 transactions and no new Sapling deposits.",
    links: [
      { label: "quantum", href: "/quantum" },
      { label: "upgrade", href: "/network/upgrade" },
    ],
  },
];

/** The upgrade named `id`; throws on an id the table does not hold. */
export function upgradeActivation(id: UpgradeActivationId): UpgradeActivation {
  const found = UPGRADE_ACTIVATIONS.find((u) => u.id === id);
  if (found === undefined) throw new Error(`no upgrade ${id}`);
  return found;
}

/** `id`'s activation height on `network`, throwing where it has none (a constant must exist). */
export function requireActivationHeight(id: UpgradeActivationId, network: UpgradeNetwork): number {
  const height = upgradeActivation(id).height[network];
  if (height === null) throw new Error(`${id} has no ${network} height`);
  return height;
}

/** The upgrade that activated at exactly `height` on `network`, or null. */
export function upgradeActivatedAt(
  network: UpgradeNetwork,
  height: number,
): UpgradeActivation | null {
  return UPGRADE_ACTIVATIONS.find((u) => u.height[network] === height) ?? null;
}
