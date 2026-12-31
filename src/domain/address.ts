import type { UpgradeNetwork } from "./network-upgrade";
import type { PqPolicy } from "./pq-spend";
import type { Transaction } from "./transaction";
import { decodeUnifiedAddress } from "./unified";

export interface TransparentAddress {
  kind: "transparent";
  address: string;
  balanceZat: number;
  totalReceivedZat: number;
  totalSentZat: number;
  txids: string[];
}

/**
 * A post-quantum transparent address (ZIP 273, NU8): a `tu` unified address whose receiver locks
 * outputs to a commitment instead of a key hash. Its payments are public, like any transparent
 * output, and found on chain by `lock`, the commitment every output paying it carries.
 *
 * `spendCount` is how many of its outputs have been spent. A post-quantum key can sign a limited
 * number of times, but how many signatures a spend carries depends on the lock's script: see
 * `policy`.
 */
export interface PostQuantumAddress {
  kind: "post-quantum";
  address: string;
  lock: string;
  balanceZat: number;
  totalReceivedZat: number;
  totalSentZat: number;
  txCount: number;
  spendCount: number;
  firstSeen: { height: number; timestamp: number } | null;
  lastSeen: { height: number; timestamp: number } | null;
  /**
   * Who must sign to spend from this address, read off a spend's script: every spend reveals the
   * same body, since the lock commits to it. Null when it was read and the body is not a template
   * this explorer reads. Absent when it was not read: never spent from, the read failed, or an API
   * older than the field.
   */
  policy?: PqPolicy | null;
}

/** Shielded addresses have no public history, by design. */
export interface ShieldedAddress {
  kind: "sapling" | "unified";
  address: string;
}

export type AddressInfo = TransparentAddress | PostQuantumAddress | ShieldedAddress;

/** The address families this chain has, independent of whether we hold any info about one. */
export type ZcashAddressKind =
  TransparentAddress["kind"] | PostQuantumAddress["kind"] | ShieldedAddress["kind"];

/**
 * Both networks' prefixes, unconditionally: `t1`/`t3` mainnet and `tm`/`t2` testnet
 * transparent, `zs1`/`ztestsapling1` Sapling, `u1`/`utest1` unified, and ZIP 316 revision 2's
 * `zu1`/`zutest1` and `tu1`/`tutest1`. The domain cannot ask
 * which deployment it runs on, and accepting both is harmless: an other-network address
 * simply 404s at the API.
 */
const TRANSPARENT = /^t(?:[13]|m|2)[a-zA-Z0-9]{20,40}$/;
const SAPLING = /^(?:zs1|ztestsapling1)[a-z0-9]{20,300}$/;
const UNIFIED = /^(?:u1|utest1|zu1|zutest1)[a-z0-9]{20,300}$/;
/** Revision 2 `tu`: decoded, since its receivers decide whether it is post-quantum. */
const TRANSPARENT_UNIFIED = /^(?:tu1|tutest1)[a-z0-9]{20,500}$/;

/**
 * The single source of truth for what a Zcash address string looks like.
 *
 * Returns `null` for anything unrecognised, including addresses from other chains (common
 * for a cross-chain transfer's boundary address). Never guesses a family.
 */
export function classifyZcashAddress(address: string | null | undefined): ZcashAddressKind | null {
  if (typeof address !== "string") return null;
  const a = address.trim();
  if (TRANSPARENT.test(a)) return "transparent";
  if (SAPLING.test(a)) return "sapling";
  if (UNIFIED.test(a)) return "unified";
  if (TRANSPARENT_UNIFIED.test(a)) {
    const decoded = decodeUnifiedAddress(a);
    if (decoded === null) return null;
    if (decoded.receivers.some((r) => r.kind === "post-quantum")) return "post-quantum";
    // A `tu` address may carry transparent receivers alone; calling that "unified" would file a
    // public address under the shielded page. Without a shielded receiver it is not one we name.
    return decoded.receivers.some((r) => r.kind === "orchard" || r.kind === "sapling")
      ? "unified"
      : null;
  }
  return null;
}

/**
 * The network a public address belongs to, from its prefix. Null for a shielded address and for
 * anything that is not an address.
 */
export function zcashAddressNetwork(address: string): UpgradeNetwork | null {
  const a = address.trim();
  if (/^t[13]/.test(a) && TRANSPARENT.test(a)) return "mainnet";
  if (TRANSPARENT.test(a)) return "testnet";
  const kind = TRANSPARENT_UNIFIED.test(a) ? classifyZcashAddress(a) : null;
  if (kind !== "post-quantum" && transparentTargetOfUnified(a) === null) return null;
  return a.startsWith("tu1") ? "mainnet" : "testnet";
}

/**
 * The transparent address a `tu` address stands for when it carries no shielded and no
 * post-quantum receiver: its one P2PKH or P2SH receiver, whose history is the address's history.
 * Null for any other string.
 */
export function transparentTargetOfUnified(address: string): string | null {
  const a = address.trim();
  if (!TRANSPARENT_UNIFIED.test(a) || classifyZcashAddress(a) !== null) return null;
  const receivers = decodeUnifiedAddress(a)?.receivers ?? [];
  const transparent = receivers.flatMap((r) =>
    r.kind === "p2pkh" || r.kind === "p2sh" ? [r.address] : [],
  );
  return transparent.length === 1 ? transparent[0]! : null;
}

/** The short form, for chrome: panel titles, badges, table cells. */
export function zcashAddressKindLabel(kind: ZcashAddressKind | null): string {
  switch (kind) {
    case "transparent":
      return "TRANSPARENT";
    case "sapling":
      return "SAPLING";
    case "unified":
      return "UNIFIED";
    case "post-quantum":
      return "POST-QUANTUM";
    case null:
      return "UNKNOWN";
  }
}

/**
 * What a transaction did to one transparent address's balance, in zatoshis.
 *
 * Outputs paying the address, minus inputs spending from it. Positive means the address
 * received on net, negative means it sent.
 *
 * This is arithmetic, not inference: it never decides which output was the payment and which
 * was change (a guess about intent this explorer refuses to make). Every input and output
 * naming this address is public, and their signed sum is a fact.
 *
 * Shielded components are not folded in: adding a shielded value balance would attribute an
 * encrypted amount to a transparent address.
 *
 * `TransparentOutput.address` is `""` for scripts naming no address (OP_RETURN, multisig);
 * those never match, so they contribute nothing.
 */
export function addressDeltaZat(tx: Transaction, address: string): number {
  const received = tx.transparentOutputs
    .filter((o) => o.address === address)
    .reduce((sum, o) => sum + o.valueZat, 0);
  const spent = tx.transparentInputs
    .filter((i) => i.address === address)
    .reduce((sum, i) => sum + i.valueZat, 0);
  return received - spent;
}

/**
 * The caveat that belongs next to the address itself.
 *
 * A unified address can carry a transparent receiver, so a destination may be called
 * shielded-capable but never shielded. Returns null where there is nothing to qualify.
 */
export function zcashAddressKindNote(kind: ZcashAddressKind | null): string | null {
  switch (kind) {
    case "unified":
      return "shielded-capable — the receiver used is not public";
    case "sapling":
      return "shielded";
    case "post-quantum":
      return "public — post-quantum transparent";
    case "transparent":
    case null:
      return null;
  }
}
