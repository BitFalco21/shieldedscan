import { describe, expect, it } from "vitest";
import { requireActivationHeight } from "@/domain/upgrade-activations";
import { blockPoolBalances, readBlockPoolBalances } from "../v1/block-pools";

const NONE = {
  transparent: 900,
  sprout: 5,
  sapling: null,
  orchard: null,
  ironwood: null,
  lockbox: null,
  fdldf: null,
};
const at = (height: number, pools: Partial<Record<keyof typeof NONE, number | null>> = {}) =>
  blockPoolBalances({ height, pools: { ...NONE, ...pools } }, "mainnet");

describe("what each pool held after a block", () => {
  it("says a pool did not exist before its upgrade, and totals the ones that did", () => {
    const { balances, unknowns } = at(requireActivationHeight("sapling", "mainnet") - 1);
    expect(balances).toMatchObject({ transparentZat: 900, sproutZat: 5, shieldedZat: 5 });
    expect(balances!.saplingZat).toBeNull();
    expect(unknowns["poolBalances.saplingZat"]).toBe("nonexistent");
    expect(unknowns["poolBalances.lockboxZat"]).toBe("nonexistent");
    expect(unknowns["poolBalances.shieldedZat"]).toBeUndefined();
  });

  it("keeps a real zero, and withholds a total a live pool is missing from", () => {
    const height = requireActivationHeight("sapling", "mainnet");
    const empty = at(height, { sapling: 0 });
    expect(empty.balances).toMatchObject({ saplingZat: 0, shieldedZat: 5 });
    expect(empty.unknowns["poolBalances.saplingZat"]).toBeUndefined();

    const unstated = at(height);
    expect(unstated.balances).toMatchObject({ saplingZat: null, shieldedZat: null });
    expect(unstated.unknowns).toMatchObject({
      "poolBalances.saplingZat": "unmeasured",
      "poolBalances.shieldedZat": "unmeasured",
    });
  });

  it("counts neither the lockbox nor transparent ZEC as shielded", () => {
    const { balances } = at(requireActivationHeight("nu6", "mainnet"), {
      sapling: 10,
      orchard: 20,
      lockbox: 1_000,
    });
    expect(balances).toMatchObject({ lockboxZat: 1_000, shieldedZat: 35 });
  });

  it("states nothing from another block at the height, a failed read or no index", async () => {
    const ref = { height: 100, hash: "aa" };
    const index = (hash: string) =>
      ({ blockAt: async () => ({ pools: { height: 100, hash, pools: NONE } }) }) as never;
    const none = { balances: null, unknowns: { poolBalances: "unmeasured" } };
    expect((await readBlockPoolBalances(index("aa"), ref, "mainnet")).balances).not.toBeNull();
    expect(await readBlockPoolBalances(index("bb"), ref, "mainnet")).toEqual(none);
    expect(await readBlockPoolBalances(undefined, ref, "mainnet")).toEqual(none);
    const broken = { blockAt: () => Promise.reject(new Error("timeout")) } as never;
    expect(await readBlockPoolBalances(broken, ref, "mainnet")).toEqual(none);
  });
});
