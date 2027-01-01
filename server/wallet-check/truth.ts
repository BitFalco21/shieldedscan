import {
  COMPACT_POOL_NAMES,
  reversedHex,
  type BlockShape,
  type BlockTx,
  type CompactPool,
  type TreeSizes,
} from "./block-shape";
import { COMPACT_CIPHERTEXT_BYTES } from "./compact-block";

/** Our own side does not add up: the run is void and nobody is judged by it. */
export class TruthError extends Error {}

/**
 * Every key our node gives a transaction. One that is not here may be a new pool after an upgrade,
 * which this check would not compare: better no result than a wrong one.
 */
const KNOWN_TX_KEYS: ReadonlySet<string> = new Set(
  (
    "in_active_chain hex height confirmations vin vout vShieldedSpend vShieldedOutput vjoinsplit orchard ironwood " +
    "valueBalance valueBalanceZat size time txid authdigest overwintered version versiongroupid locktime " +
    "expiryheight blockhash blocktime joinSplitPubKey joinSplitSig bindingSig valuePoolDeltas coinbase pqvin pqvout"
  ).split(" "),
);

type Json = Readonly<Record<string, unknown>>;

const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function objects(v: unknown, what: string): Json[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || !v.every(isObject)) throw new TruthError(`${what} is not a list`);
  return v;
}

function hex(v: unknown, bytes: number, what: string): string {
  if (typeof v !== "string" || !/^[0-9a-f]*$/.test(v) || v.length < bytes * 2)
    throw new TruthError(`${what} is not hex`);
  return v;
}

function whole(v: unknown, what: string): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0)
    throw new TruthError(`${what} is not a number`);
  return v;
}

const HASH_BYTES = 32;
const hash = (v: unknown, what: string): string => {
  const h = hex(v, HASH_BYTES, what);
  if (h.length !== HASH_BYTES * 2) throw new TruthError(`${what} has a wrong length`);
  return h;
};
const ciphertext = (v: unknown): string =>
  hex(v, COMPACT_CIPHERTEXT_BYTES, "encCiphertext").slice(0, COMPACT_CIPHERTEXT_BYTES * 2);

/** Sapling's values are printed with their bytes reversed, Orchard's and Ironwood's as they are. */
const reversed = (v: unknown, what: string): string => reversedHex(hash(v, what));

const actions = (bundle: unknown, what: string) =>
  objects(isObject(bundle) ? bundle.actions : undefined, what).map((a) => ({
    nullifier: hash(a.nullifier, `${what} nullifier`),
    commitment: hash(a.cmx, `${what} cmx`),
    ephemeralKey: hash(a.ephemeralKey, `${what} ephemeralKey`),
    ciphertext: ciphertext(a.encCiphertext),
  }));

function expectedTx(tx: Json, index: number): BlockTx {
  const strange = Object.keys(tx).filter((key) => !KNOWN_TX_KEYS.has(key));
  if (strange.length > 0) throw new TruthError(`unknown in a transaction: ${strange.join(", ")}`);
  return {
    txid: hash(tx.txid, "txid"),
    index,
    saplingSpends: objects(tx.vShieldedSpend, "vShieldedSpend").map((s) => ({
      nullifier: reversed(s.nullifier, "spend nullifier"),
    })),
    sapling: objects(tx.vShieldedOutput, "vShieldedOutput").map((o) => ({
      commitment: reversed(o.cmu, "cmu"),
      ephemeralKey: reversed(o.ephemeralKey, "output ephemeralKey"),
      ciphertext: ciphertext(o.encCiphertext),
    })),
    orchard: actions(tx.orchard, "orchard"),
    ironwood: actions(tx.ironwood, "ironwood"),
  };
}

function treeSizes(trees: unknown): TreeSizes {
  if (!isObject(trees)) throw new TruthError("no tree sizes");
  const strange = Object.keys(trees).filter((k) => !COMPACT_POOL_NAMES.includes(k as CompactPool));
  if (strange.length > 0) throw new TruthError(`unknown tree: ${strange.join(", ")}`);
  // A pool that has no tree yet is left out by the node: nothing was ever added to it.
  return Object.fromEntries(
    COMPACT_POOL_NAMES.map((pool) => {
      const tree = trees[pool];
      return [pool, isObject(tree) ? whole(tree.size, `${pool} tree size`) : 0];
    }),
  ) as TreeSizes;
}

/** One block of our node's `getblock <height> 2`, reduced to what is compared. */
export function expectedBlock(raw: unknown): BlockShape {
  if (!isObject(raw)) throw new TruthError("a block is not an object");
  return {
    height: whole(raw.height, "height"),
    hash: hash(raw.hash, "hash"),
    prevHash: hash(raw.previousblockhash, "previousblockhash"),
    headerHash: null,
    time: whole(raw.time, "time"),
    txs: objects(raw.tx, "tx").map(expectedTx),
    treeSizes: treeSizes(raw.trees),
  };
}

/**
 * Holds our reading against the node's own count: each pool's tree must have grown by exactly the
 * notes we read in the block. A note we overlooked would otherwise become a fault of every server.
 */
export function assertAddsUp(block: BlockShape, parentSizes: TreeSizes): void {
  for (const pool of COMPACT_POOL_NAMES) {
    const read = block.txs.reduce((n, tx) => n + tx[pool].length, 0);
    const grown = (block.treeSizes[pool] ?? 0) - (parentSizes[pool] ?? 0);
    if (read !== grown)
      throw new TruthError(
        `block ${block.height}: ${read} ${pool} notes read, its tree grew by ${grown}`,
      );
  }
}
