/** Deterministic fake 64-char hex id from a hex-only seed (0-9 a-f). */
export function hex64(seed: string): string {
  if (!/^[0-9a-f]+$/.test(seed)) throw new Error(`hex64 seed must be hex: ${seed}`);
  return seed.padEnd(64, "0");
}

/**
 * A fake serialised transaction for the detail page's raw view: the v5 header group a
 * real NU5 transaction starts with, then the txid cycled to a plausible length. Sample
 * data like everything else here — long enough to prove the collapsed view and the copy
 * affordance, deterministic so tests can assert against it.
 */
export function fakeRawHex(txid: string): string {
  return `050000800a27a726${txid.repeat(6)}`;
}

export const TIP_HEIGHT = 2_481_032;
export const TIP_TIME = 1_783_875_480; // 2026-07-12 ~17:38 UTC

/**
 * A txid the fixture hub holds in its queue, so the `/tx` page's queued state renders in preview
 * builds and the end-to-end suites. No fixture transaction has it.
 */
export const HUB_QUEUED_TXID = "5ea1ed0000000000000000000000000000000000000000000000000000c0ffee";

/**
 * Coinbase payees. Three pools take turns mining the fixture chain, and each block also
 * pays the three Canopy funding streams — the era `TIP_HEIGHT` sits in. Streams are `t3`
 * (P2SH) because that is what they are on mainnet.
 *
 * The first two are real pool payout addresses in `MINING_POOL_LABELS`, one with a logo and one
 * without, so the MINER column renders a named pool both ways beside an unnamed address.
 */
export const ADDR_MINER = "t1SqwRAAdSig6dE4EBPLonAait219VmkUjP";
export const ADDR_MINER_B = "t1e6hceYHkzCbwcwGZzKeMfXXW7x7gr19Cw";
export const ADDR_MINER_C = "t1SoloMinerPayoutFixture000003";
export const ADDR_FS_FOUNDATION = "t3FoundationStreamFixture00001";
export const ADDR_FS_BOOTSTRAP = "t3BootstrapStreamFixture000001";
export const ADDR_FS_GRANTS = "t3MajorGrantsStreamFixture0001";

export const ADDR_ALICE = "t1XWk29dAliceFixtureAddr000001";
export const ADDR_BOB = "t1Rq77maBobFixtureAddress00001";
export const ADDR_SAPLING = "zs1exampleshieldedsaplingaddressfixture0000000000000001";
export const ADDR_VAULT = "t1ThorVaultBoundaryFixture0001";

/**
 * A real mainnet post-quantum address (ZIP 273, NU8) and the lock its outputs carry: the address
 * page, the transaction page's PQ entries and search all render from these.
 */
export const PQ_LOCK = "36978e25b8c6e43786f921668dc4ac7b1add7dbd779a63f95ce66774ee5a3ca7";
export const ADDR_PQ =
  "tu1p8asl6jmwygq5uxklyuwunnv83fxrntnvxy2w32c6m665nepqp5rs8ttezzv4f2emkkthn3jylg98n2lfvkl37rk";

/** The one key behind `PQ_LOCK`: its single-key body hashes to the lock (read off a mainnet spend). */
export const PQ_KEY =
  "496ee0d851db3a0d24efaaee84cc479747e166d436366d56aeafbcbe74a42e07558a0c184fb06185";

/**
 * A real 2-of-3 lock and its three keys, from the body testnet transaction 8990a0f1… revealed.
 * The fixture chain spends it to show a threshold spend; its address there is mainnet-encoded.
 */
export const PQ_MULTI_LOCK = "db749830eec58a6734965ca1dee232e9342ad26813fbe7b77ca9d261f95d39eb";
/** `PQ_MULTI_LOCK`'s mainnet address, as `postQuantumAddress` encodes it. */
export const ADDR_PQ_MULTI =
  "tu1lvpafwrhycecllj9wz2qc9kyk3tpefd99934xh60q8aflcu0exf3guc23hmf875sej8l9a06suetzmtj4y5mynxe";
export const PQ_MULTI_KEYS = [
  "5d2c996ba3becf7d349d1bcfead1dac875d653d31790d09e85c95f38f835c95d88e2c05687f23eb2",
  "bfa67a22b4dc307f2b0bb41541acba140973d2c715bb8587bf19ea8e1275ba092ea58498173849e7",
  "d06f536f075060cb46364ed07dcde8890df7622064bbe3de3af6670fbafbe5f5cd9f400c21ceb3f1",
];

/**
 * A unified delivery address, for the one cross-chain crossing that lands on the shielded
 * side. `pulseZcashEnd` sends a unified or Sapling delivery to the boundary hub rather than
 * into the transparent box, and this fixture exercises that branch.
 *
 * Deliberately not decodable: `decodeUnifiedAddress` refuses it and the receiver panel is
 * absent, which is harmless here, where the address is a destination rather than a page's
 * subject.
 */
export const ADDR_UNIFIED = "u1fixtureunifiedboundaryaddress000000000000";

/**
 * Two real mainnet addresses. `ADDR_EXCHANGE` has a name in `ADDRESS_LABELS` and
 * `ADDR_UNNAMED` does not, so one fixture transaction renders both halves of `AddressLink`.
 *
 * Both are rich-list rows (#2 and #3), so `getAddress` resolves them through
 * `richListAddresses()`. Neither is in `addresses.ts`, so no hand-maintained balance can go
 * out of date.
 */
export const ADDR_EXCHANGE = "t1gsBrGZGMyDGZw2icGnMpVBuEGVWip5kH8";
export const ADDR_UNNAMED = "t1cpC3SS8okUsMQwTqWgzyA1k237B3WCeco";
