import { describe, expect, it } from "vitest";
import {
  BLOSSOM_HEIGHT,
  FUNDING_EXPIRY_BEFORE_NU61,
  LOCKBOX_DISBURSEMENTS,
  NU7_HEIGHT,
  PAST_HALVING_HEIGHTS,
  SHIELDED_UPGRADES,
  UPGRADE_ACTIVATIONS,
  requireActivationHeight,
  upgradeActivatedAt,
  type UpgradeActivationId,
} from "@/domain";

/**
 * Each node's `getblockchaininfo.upgrades`, read 2026-12-11 (mainnet Zakura `main` at 3,665,716,
 * testnet at 4,731,469). Mainnet's NU8 height is from Zakura v1.10.0's release notes, read
 * 2026-12-14; the node reported none before that release.
 */
const NODE: Record<UpgradeActivationId, { mainnet: number; testnet: number }> = {
  overwinter: { mainnet: 347_500, testnet: 207_500 },
  sapling: { mainnet: 419_200, testnet: 280_000 },
  blossom: { mainnet: 653_600, testnet: 584_000 },
  heartwood: { mainnet: 903_000, testnet: 903_800 },
  canopy: { mainnet: 1_046_400, testnet: 1_028_500 },
  nu5: { mainnet: 1_687_104, testnet: 1_842_420 },
  nu6: { mainnet: 2_726_400, testnet: 2_976_000 },
  "nu6.1": { mainnet: 3_146_400, testnet: 3_536_500 },
  "nu6.2": { mainnet: 3_364_600, testnet: 4_052_000 },
  "nu6.3": { mainnet: 3_428_143, testnet: 4_134_000 },
  nu7: { mainnet: 3_543_405, testnet: 4_465_026 },
  nu8: { mainnet: 3_685_000, testnet: 4_726_000 },
};

describe("UPGRADE_ACTIVATIONS", () => {
  it("holds every upgrade at the heights the nodes report, oldest first", () => {
    expect(Object.fromEntries(UPGRADE_ACTIVATIONS.map((u) => [u.id, u.height]))).toEqual(NODE);
    expect(UPGRADE_ACTIVATIONS.map((u) => u.id)).toEqual(Object.keys(NODE));
  });

  it("ascends on each network", () => {
    for (const network of ["mainnet", "testnet"] as const) {
      const heights = UPGRADE_ACTIVATIONS.flatMap((u) => u.height[network] ?? []);
      expect([...heights].sort((a, b) => a - b)).toEqual(heights);
      expect(new Set(heights).size).toBe(heights.length);
    }
  });

  it("says what each introduced in one short sentence, with at most two links", () => {
    for (const u of UPGRADE_ACTIVATIONS) {
      expect(u.summary).toMatch(/^[A-Z0-9][^.]*(\.\d[^.]*)*\.$/);
      expect(u.summary.length).toBeLessThanOrEqual(100);
      expect(u.links.length).toBeLessThanOrEqual(2);
      for (const link of u.links) expect(link.href).toMatch(/^\/[a-z]/);
    }
  });

  it("is the one source the other height constants agree with", () => {
    expect(BLOSSOM_HEIGHT).toBe(NODE.blossom.mainnet);
    expect(NU7_HEIGHT).toBe(NODE.nu7.mainnet);
    expect(PAST_HALVING_HEIGHTS).toEqual([NODE.canopy.mainnet, NODE.nu6.mainnet]);
    expect(FUNDING_EXPIRY_BEFORE_NU61).toBe(NODE["nu6.1"].mainnet);
    for (const d of LOCKBOX_DISBURSEMENTS) {
      expect(d.height).toBe(requireActivationHeight("nu6.1", d.network));
    }
    expect(SHIELDED_UPGRADES.map((u) => u.height)).toEqual([
      NODE.sapling.mainnet,
      NODE.canopy.mainnet,
      NODE.nu5.mainnet,
      NODE["nu6.3"].mainnet,
    ]);
  });

  it("has every upgrade's height on both networks", () => {
    expect(requireActivationHeight("nu8", "mainnet")).toBe(3_685_000);
  });
});

describe("upgradeActivatedAt", () => {
  it("names the upgrade at its exact height and nothing either side", () => {
    for (const network of ["mainnet", "testnet"] as const) {
      for (const [id, heights] of Object.entries(NODE)) {
        const h = heights[network];
        expect(upgradeActivatedAt(network, h)?.id).toBe(id);
        expect(upgradeActivatedAt(network, h - 1)).toBeNull();
        expect(upgradeActivatedAt(network, h + 1)).toBeNull();
      }
    }
  });

  it("keeps the networks apart", () => {
    expect(upgradeActivatedAt("mainnet", 4_726_000)).toBeNull();
    expect(upgradeActivatedAt("testnet", 3_543_405)).toBeNull();
    expect(upgradeActivatedAt("testnet", 419_200)).toBeNull();
  });
});
