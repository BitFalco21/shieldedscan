import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ECOSYSTEM_LOGOS } from "@/features/ecosystem/logos.generated";
import { ADDRESS_LABELS } from "../address-label";
import { base58checkDecode } from "../encoding/base58check";
import {
  MINING_POOLS,
  MINING_POOL_LABELS,
  SHIELDED_POOL_MARKERS,
  miningPoolOf,
  shieldedCoinbasePoolOf,
} from "../mining-pools";

/**
 * The reviewed list, restated by hand so an edit to the registry has to be made twice. Exact
 * equality is also what keeps every held-back address out: none is written down anywhere.
 */
const EXPECTED: Record<string, string> = {
  t1MKn34KBa8Xh4g8qU8psibBXvURafphVn7: "ViaBTC",
  t1SEgZvXCu3ceE42qrq5pCeSq7HbLjX8NJv: "ViaBTC",
  t1at7nVNsv6taLRrNRvnQdtfLNRDfsGc3Ak: "ViaBTC",
  t1ZVi2YGk98tEGYcNpXYnJFWCoLG2oYwv3J: "ViaBTC",
  t1K79TgQbqu74d6rBmsMu2oFEXEwAmdYiT7: "ViaBTC",
  t1SqwRAAdSig6dE4EBPLonAait219VmkUjP: "Foundry USA",
  t1PEp2GJLSdhDfCKqc2J211WKDUS1NfoQNy: "F2Pool",
  t1TVdjqU1APVQmCRRnzbqfjz6wR2qtBnnoc: "Luxor",
  t1XQZdZMnzXBcL8yx2PR27dSNrqctgwLgux: "Luxor",
  t1Zdu26WGAzCJR1waaTUNMRx57nHbwdjTd2: "Luxor",
  t1VTjv7XF3hYqxQkxKmHHErvus3bDrbbkGg: "2Miners",
  t1QxTHUputbmZRxd3EqP671sLqd6KNBQbXJ: "2Miners",
  t1fu6KgYtHEXk2ZhTpM1XD7jbnSmW6wokDM: "2Miners",
  t1bnxtY7aLCjWx9Ru1YcGwRWch3eEWUFK7u: "2Miners",
  t1L2b66MXbgpVMXDfUa94GCBFAN4dCxGohM: "AntPool",
  t1Y2tYgDJnH4m1uQPDXxvXQSh1Jbun3AP22: "KuPool",
  t1e6hceYHkzCbwcwGZzKeMfXXW7x7gr19Cw: "Kryptex",
  t1eBv4a3wBhVaFgWYjXrFYTU7pruCWaBpLW: "NiceHash",
  t1cQA9Rxn31tqHcgZzydrpDjgsQGmjpBgpB: "Mining-Dutch",
  t1Uo7EN1A3GN29UjQJbUFYvrhxQd6Gt7qdA: "ZEC Mining Pool",
  // Earlier years.
  t1godRk4oKt689om4Q3CbmA9wsuhm1rUvLR: "ViaBTC",
  t1aZvxRLCGVeMPFXvqfnBgHVEbi4c6g8MVa: "F2Pool",
  t1YN48pMwyG4aszU411jKdY7MHyPpJB8jPq: "F2Pool",
  t1ZYZS6ynUDbvht7vH3dMiM3rsAJ1p6EGWC: "AntPool",
  t1a4eP8SuDGVizftxMcFh9DEDYi1XzKarfz: "AntPool",
  t1Xvjk8XQZ6S87n83ZCHRdoFJ8GZ7sq4FZN: "AntPool",
  t1bo889qq1f24fEwEC5efozKWfAvWe3tEww: "AntPool",
  t1L2rjgGrvEqfrA5zqUca4GGxAeQg47CTpG: "Luxor",
  t1dzbQ2bnAGwBVHZykfKYTQYyZY1AjrS1Mg: "2Miners",
  t1NSiJnvv1A6uUfkLj4Zi6cLMqQ44SC8ja4: "2Miners",
  t1LRTUjrLE2RHsS75cjCrxB7xaLTwaVkwao: "2Miners",
  t1Pxv9u2jWySHJPFpKimYMAtEbdHEvuYdS2: "2Miners",
  t1ajyFP7GnauoDFaM8MqJx9ouQjKS3tbA7g: "2Miners",
  t1QmwNr6jNRqGSojh1yHjzfL3EhCsG6LxC7: "Poolin",
  t1bJgWJgHgrs6K9L96T9tSK1EBs3iNSzfJq: "Poolin",
  t1dDC48of9TQH2ewNb7za7x5ZiCT2Fo4xC6: "Poolin",
  t1ZMXcX4ccb7DNoN2nPDEfhWqLtAGeQ2obE: "Poolin",
  t1bzsJ7mRyHwsuXEPMud32SFTjLJ7FrWfpf: "Poolin",
  t1fD2SKAFthHmZmGDfekQFW11M6m2kPYpe7: "Poolin",
  t1XepX38RxS3o5hLioLbaNb6Fa2Y2Be55xw: "Flypool",
  t1ZJQNuop1oytQ7ow4Kq8o9if3astavba5W: "Flypool",
  t1VpYecBW4UudbGcy4ufh61eWxQCoFaUrPs: "Flypool",
  t1Xk6GeseeV8FSDpgr359yL2LmaRtUdWgaq: "Coinotron",
  t1Tqy2u2qgTdcVf7TRxC2KGrxwcuzfdgnSf: "Coinotron",
  t1Z4fP81GQcwfpTYuRafeM1ACfyZUoNRKaB: "Coinotron",
  t1fypqjbxSoiq27rFfXuE6iTHkoBXXpY1J4: "Coinotron",
  t3QCnVBcbYLdSUtXt8WSDArZa3B5yU8xGne: "Luxor",
  t3Zzv9DB7vHkpTUBHAf3KewPCqH8cqaaAui: "Luxor",
  t1ShwyK2o1Pj2qTpz33tqG8aEMszcxxmax8: "Luxor",
  t1bEGpCsvYenFdw3YqSFJazJBefNGnY5TK3: "Poolin",
  t1QQzmFKJ2mBtGqemrVZoL8eJAjWykBeiHK: "Poolin",
  t1SHELKoRmkt7y6Ve7WUoCkJMhnS3Dt2q4i: "AntPool",
  t1W6x554SHTEQEkUUUunKgi7JgmCHPgX9P3: "Mining-Dutch",
};

/**
 * A mainnet transparent payout: P2PKH (version 0x1C 0xB8, `t1`) or P2SH (0x1C 0xBD, `t3`, which
 * some pools pay to), then a 20-byte hash, behind a valid checksum.
 */
function isMainnetTransparent(address: string): boolean {
  const payload = base58checkDecode(address);
  return (
    payload !== null &&
    payload.length === 22 &&
    payload[0] === 0x1c &&
    (payload[1] === 0xb8 || payload[1] === 0xbd)
  );
}

describe("MINING_POOL_LABELS", () => {
  it("names exactly the reviewed addresses, each with its pool", () => {
    const actual = Object.fromEntries(
      Object.entries(MINING_POOL_LABELS).map(([a, l]) => [a, MINING_POOLS[l.miningPool].name]),
    );
    expect(actual).toEqual(EXPECTED);
  });

  it("holds only well-formed mainnet addresses, so a typo cannot name a stranger", () => {
    for (const address of Object.keys(MINING_POOL_LABELS)) {
      expect(isMainnetTransparent(address), address).toBe(true);
    }
  });

  it("shares no address with ADDRESS_LABELS, so an address never has two names", () => {
    for (const address of Object.keys(MINING_POOL_LABELS)) {
      expect(ADDRESS_LABELS[address], address).toBeUndefined();
    }
  });

  it("records evidence on every entry", () => {
    for (const [address, label] of Object.entries(MINING_POOL_LABELS)) {
      expect(label.evidence.length, address).toBeGreaterThan(20);
    }
  });
});

describe("MINING_POOLS", () => {
  it("keys every pool by its own id", () => {
    for (const [id, pool] of Object.entries(MINING_POOLS)) expect(pool.id).toBe(id);
  });

  it("has unique display names", () => {
    const names = Object.values(MINING_POOLS).map((p) => p.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("points only at committed, reviewed logos", () => {
    for (const pool of Object.values(MINING_POOLS)) {
      if (pool.logo === null) continue;
      expect(ECOSYSTEM_LOGOS.has(pool.logo), pool.logo).toBe(true);
      expect(existsSync(join(process.cwd(), "public/ecosystem/logos", `${pool.logo}.png`))).toBe(
        true,
      );
    }
  });
});

describe("miningPoolOf", () => {
  it("resolves a labelled payout address to its pool", () => {
    expect(miningPoolOf("t1SEgZvXCu3ceE42qrq5pCeSq7HbLjX8NJv")).toEqual({
      id: "viabtc",
      name: "ViaBTC",
      logo: "viabtc",
    });
  });

  it("never names an address from a marker: Sluicey has no reviewed address", () => {
    expect(Object.values(MINING_POOL_LABELS).some((l) => l.miningPool === "sluicey")).toBe(false);
  });

  it("is null for any other address, never a guess", () => {
    expect(miningPoolOf("t1cpC3SS8okUsMQwTqWgzyA1k237B3WCeco")).toBeNull();
    // A near miss: one character off a labelled address names nobody.
    expect(miningPoolOf("t1SEgZvXCu3ceE42qrq5pCeSq7HbLjX8NJw")).toBeNull();
  });
});

describe("SHIELDED_POOL_MARKERS", () => {
  it("names exactly the reviewed markers, each a pool's, over bounded heights", () => {
    expect(
      SHIELDED_POOL_MARKERS.map((m) => [m.miningPool, m.marker, m.fromHeight, m.toHeight]),
    ).toEqual([
      ["sluicey", "Get Sluicey Yall sluicey.xyz", 3_433_173, null],
      ["zec-mining-pool", "zecminingpool.com", 3_482_343, null],
      ["poolin", "/poolin.com/", 1_048_601, 1_168_819],
    ]);
    for (const m of SHIELDED_POOL_MARKERS) {
      expect(Object.hasOwn(MINING_POOLS, m.miningPool)).toBe(true);
      expect(m.basis).toBe("coinbase-tag");
      // A short marker would match tags it was never reviewed on; an empty one matches every tag.
      expect(m.marker.length, m.marker).toBeGreaterThanOrEqual(8);
      expect(m.evidence.length).toBeGreaterThan(20);
      if (m.toHeight !== null) expect(m.toHeight).toBeGreaterThanOrEqual(m.fromHeight);
    }
  });

  it("holds no marker inside another pool's, so one marker cannot imply a second pool", () => {
    for (const a of SHIELDED_POOL_MARKERS) {
      for (const b of SHIELDED_POOL_MARKERS) {
        if (a.miningPool !== b.miningPool) expect(a.marker.includes(b.marker)).toBe(false);
      }
    }
  });
});

describe("shieldedCoinbasePoolOf", () => {
  const tag = `"🌸: Get Sluicey Yall sluicey.xyz`;
  const at = (over: { minerKind?: string | null; coinbaseTag?: string | null; height?: number }) =>
    shieldedCoinbasePoolOf({
      minerKind: "shielded",
      coinbaseTag: tag,
      height: 3_600_000,
      ...over,
    });

  it("names the pool on a shielded coinbase whose tag carries its marker", () => {
    expect(at({})).toBe("sluicey");
    expect(at({ coinbaseTag: "🌸zecminingpool.com" })).toBe("zec-mining-pool");
    expect(at({ coinbaseTag: "/poolin.com/", height: 1_100_000 })).toBe("poolin");
  });

  it("names nobody outside the marker's reviewed heights", () => {
    expect(at({ height: 3_433_172 })).toBeNull();
    expect(at({ height: 3_433_173 })).toBe("sluicey");
    expect(at({ coinbaseTag: "/poolin.com/", height: 1_168_819 })).toBe("poolin");
    expect(at({ coinbaseTag: "/poolin.com/", height: 1_168_820 })).toBeNull();
    expect(at({ coinbaseTag: "/poolin.com/", height: 1_048_600 })).toBeNull();
  });

  it("never names a transparent payout, or a block with no tag, from a tag", () => {
    expect(at({ minerKind: "transparent" })).toBeNull();
    expect(at({ minerKind: "unknown" })).toBeNull();
    expect(at({ minerKind: null })).toBeNull();
    expect(at({ coinbaseTag: null })).toBeNull();
    expect(at({ coinbaseTag: "🌸" })).toBeNull();
  });

  it("names nobody when a tag carries two pools' markers, and matches case exactly", () => {
    expect(at({ coinbaseTag: `${tag} zecminingpool.com` })).toBeNull();
    expect(at({ coinbaseTag: "ZECMININGPOOL.COM" })).toBeNull();
  });
});
