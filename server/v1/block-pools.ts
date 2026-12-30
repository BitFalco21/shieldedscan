import { POOL_NAMES, VALUE_POOL_NAMES, type PoolName, type ValuePoolName } from "@/domain";
import type { UpgradeNetwork } from "@/domain/network-upgrade";
import { requireActivationHeight, type UpgradeActivationId } from "@/domain/upgrade-activations";
import type { ChainIndexStore } from "../chain-index-store";
import type { V1BlockPoolBalances, V1Unknowns } from "./dto";

/**
 * What each value pool held once a block was applied, from the block's own row (the node's
 * `valuePools`, stored at ingestion). Sprout and transparent date from the first blocks.
 */

/** The upgrade that created each pool; the others have existed since launch. */
const CREATED_BY: Partial<Record<ValuePoolName, UpgradeActivationId>> = {
  sapling: "sapling",
  orchard: "nu5",
  ironwood: "nu6.3",
  lockbox: "nu6",
  fdldf: "nu8",
};

const FIELD = "poolBalances";

/**
 * A null balance is one of two facts. Before the pool's upgrade it did not exist, so it held
 * nothing and adds nothing to a total. After it, the node did not state the pool on that block
 * (it leaves out one that has never held anything), which is not ours to call zero.
 */
export function blockPoolBalances(
  row: { height: number; pools: Readonly<Record<ValuePoolName, number | null>> } | null,
  network: UpgradeNetwork,
): { balances: V1BlockPoolBalances | null; unknowns: V1Unknowns } {
  if (row === null) return { balances: null, unknowns: { [FIELD]: "unmeasured" } };
  const unknowns: V1Unknowns = {};
  const existed = (pool: ValuePoolName) => {
    const by = CREATED_BY[pool];
    return by === undefined || row.height >= requireActivationHeight(by, network);
  };
  const byPool = {} as Record<ValuePoolName, number | null>;
  for (const pool of VALUE_POOL_NAMES) {
    byPool[pool] = existed(pool) ? row.pools[pool] : null;
    if (byPool[pool] === null) {
      unknowns[`${FIELD}.${pool}Zat`] = existed(pool) ? "unmeasured" : "nonexistent";
    }
  }
  const shielded = POOL_NAMES.filter(existed).map((p: PoolName) => byPool[p]);
  const known = shielded.filter((v): v is number => v !== null);
  const shieldedZat =
    known.length === shielded.length ? known.reduce((sum, v) => sum + v, 0) : null;
  if (shieldedZat === null) unknowns[`${FIELD}.shieldedZat`] = "unmeasured";
  return {
    balances: {
      transparentZat: byPool.transparent,
      sproutZat: byPool.sprout,
      saplingZat: byPool.sapling,
      orchardZat: byPool.orchard,
      ironwoodZat: byPool.ironwood,
      lockboxZat: byPool.lockbox,
      fdldfZat: byPool.fdldf,
      shieldedZat,
    },
    unknowns,
  };
}

/** The balances after the block `ref` names. An index without that very block states none. */
export async function readBlockPoolBalances(
  index: Pick<ChainIndexStore, "blockAt"> | undefined,
  ref: { height: number; hash: string },
  network: UpgradeNetwork,
) {
  let row: Awaited<ReturnType<ChainIndexStore["blockAt"]>>;
  try {
    row = await index?.blockAt(ref.height);
  } catch {
    // An optional part of the block: its failure costs the balances, never the block.
    row = undefined;
  }
  return blockPoolBalances(row?.pools.hash === ref.hash ? row.pools : null, network);
}
