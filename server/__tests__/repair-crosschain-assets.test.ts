import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Pool } from "pg";
import type { CrossChainTransfer } from "@/domain";
import { parseIntentsTransactions } from "@/data/crosschain/near-intents";
import { PostgresStorePort } from "../postgres-crosschain-store";
import {
  nativeRelabels,
  repairIntentsDirection,
  repairNativeLabels,
} from "../repair-crosschain-assets";
import type { IntentsCursor, IntentsPage } from "../venues";
import { RateLimiter } from "../rate-limit";
import { venueSlot } from "../venue-slot";

/**
 * The cross-chain label repair against a real Postgres, in a database of its own, with a fake
 * venue: the native-coin relabel, the history re-read, its refusals and its resumability.
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

async function createTestDatabase(url: string): Promise<string> {
  const name = "explorer_crosschain_assets_test";
  const admin = new Pool({ connectionString: withDatabase(url, "postgres"), max: 1 });
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }
  return withDatabase(url, name);
}

const T0 = 1_790_000_000;

function stored(id: string, over: Partial<CrossChainTransfer> = {}): CrossChainTransfer {
  return {
    id,
    direction: "in",
    protocol: "near-intents",
    counterpartChain: "SOL",
    counterpartAsset: "SOL asset",
    counterpartAmount: 10,
    counterpartIsSynthetic: false,
    counterpartTxHash: null,
    counterpartAddress: null,
    zcashTxid: null,
    zcashAddress: null,
    zecAmountZat: 100_000_000,
    usdValueAtSwap: 400,
    counterpartUsdAtSwap: 400,
    venueDepositAddress: null,
    status: "completed",
    timestamp: T0,
    ...over,
  };
}

/** A venue row as the explorer API returns it, inbound to Zcash. */
function venueRow(
  hash: string,
  originAsset: string,
  createdAt: number,
  amountOutZat = 100_000_000,
) {
  return {
    intentHashes: hash,
    originAsset,
    destinationAsset: "nep141:zec.omft.near",
    status: "SUCCESS",
    createdAtTimestamp: createdAt,
    amountOut: String(amountOutZat),
    amountInFormatted: "10",
    amountInUsd: "400",
    amountOutUsd: "400",
    recipientType: "DESTINATION_CHAIN",
    destinationChainTxHashes: ["ab".repeat(32)],
    depositAddress: `dep-${hash}`,
  };
}

const SOL_USDC = "nep141:sol-5ce3bf3a31af18be40ba30f721101b4341690186.omft.near";

/** A fake venue serving fixed pages, newest first; records every cursor it was asked for. */
function fakeVenue(pages: unknown[][]) {
  const asked: (IntentsCursor | null)[] = [];
  const fetchPage = async (
    _direction: "in" | "out",
    cursor: IntentsCursor | null,
  ): Promise<IntentsPage> => {
    asked.push(cursor);
    const index = cursor === null ? 0 : Number(cursor.lastDepositAddress.replace("page-", ""));
    const rows = pages[index] ?? [];
    return {
      transfers: parseIntentsTransactions(rows),
      rawCount: rows.length,
      next:
        index + 1 < pages.length
          ? { lastDepositAddress: `page-${index + 1}`, lastDepositMemo: "" }
          : null,
    };
  };
  return { fetchPage, asked };
}

describeDb("the cross-chain token label repair", () => {
  let pool: Pool;
  let store: PostgresStorePort;

  beforeAll(async () => {
    const url = await createTestDatabase(DATABASE_URL!);
    store = new PostgresStorePort(url);
    await store.migrate("server/schema.sql");
    pool = new Pool({ connectionString: url, max: 2 });
  });

  afterAll(async () => {
    await store?.close();
    await pool?.end();
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE crosschain_transfer, ingest_state");
  });

  const row = async (id: string) =>
    (
      await pool.query(
        `SELECT counterpart_chain, counterpart_asset, counterpart_asset_id, counterpart_is_synthetic
           FROM crosschain_transfer WHERE id = $1`,
        [id],
      )
    ).rows[0];

  it("stores the venue's asset id on upsert, and a later upsert without one keeps it", async () => {
    await store.upsert([stored("near-intents-a", { counterpartAssetId: SOL_USDC })]);
    await store.upsert([stored("near-intents-a")]);
    expect((await row("near-intents-a")).counterpart_asset_id).toBe(SOL_USDC);
  });

  describe("the venue slot both processes share", () => {
    beforeEach(async () => {
      await pool.query("TRUNCATE venue_request_slot");
    });

    it("hands a second caller the next free instant, and a free slot no wait", async () => {
      const a = venueSlot(pool, "near-intents", 5_200);
      const b = venueSlot(pool, "near-intents", 5_200);
      expect(await a()).toBe(0);
      const wait = await b();
      expect(wait).toBeGreaterThan(5_000);
      expect(wait).toBeLessThanOrEqual(5_200);
      // Another venue's slot is its own.
      expect(await venueSlot(pool, "maya", 5_200)()).toBe(0);
    });

    it("spaces two limiters that share it, as two processes would be", async () => {
      const starts: number[] = [];
      const limiter = () => new RateLimiter(0, venueSlot(pool, "near-intents", 300));
      const task = async () => {
        starts.push(Date.now());
      };
      // A caller starts when its reservation returns, so two starts can sit one query's latency
      // closer than the interval; the venue's real interval keeps 200 ms over its limit for that.
      await Promise.all([limiter().run(task), limiter().run(task), limiter().run(task)]);
      starts.sort((x, y) => x - y);
      expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(250);
      expect(starts[2]! - starts[1]!).toBeGreaterThanOrEqual(250);
    });

    it("costs the caller nothing when the database cannot answer", async () => {
      const broken = new Pool({ connectionString: "postgres://nobody@127.0.0.1:1/none", max: 1 });
      expect(await venueSlot(broken, "near-intents", 5_200)()).toBe(0);
      await broken.end();
    });
  });

  describe("natives", () => {
    beforeEach(async () => {
      await store.upsert([
        stored("near-intents-base", { counterpartChain: "BASE", counterpartAsset: "BASE" }),
        stored("near-intents-arb", { counterpartChain: "ARB", counterpartAsset: "ARB" }),
        stored("near-intents-tron", { counterpartChain: "TRON", counterpartAsset: "TRON" }),
        stored("near-intents-btc", { counterpartChain: "BTC", counterpartAsset: "BTC" }),
        // Midgard never had the bug, and a THOR row labelled THOR is not touched.
        stored("thorchain-x", {
          protocol: "thorchain",
          counterpartChain: "ARB",
          counterpartAsset: "ARB",
        }),
      ]);
    });

    it("lists every pair whose coin differs from its chain's name", () => {
      expect(nativeRelabels()).toEqual(
        expect.arrayContaining([
          { chain: "BASE", coin: "ETH" },
          { chain: "ARB", coin: "ETH" },
          { chain: "TRON", coin: "TRX" },
          { chain: "CARDANO", coin: "ADA" },
        ]),
      );
      expect(nativeRelabels().some((p) => p.chain === "BTC")).toBe(false);
    });

    it("counts and changes nothing on a dry run", async () => {
      const r = await repairNativeLabels(pool, false);
      expect(r.byChain.map((c) => [c.chain, c.rows])).toEqual([
        ["ARB", 1],
        ["BASE", 1],
        ["TRON", 1],
      ]);
      expect(r.rewritten).toBe(0);
      expect((await row("near-intents-base")).counterpart_asset).toBe("BASE");
    });

    it("never relabels a token the parser or the intents phase named, on any number of runs", async () => {
      await store.upsert([
        // The real ARB and OP tokens, as the new parser stores them: the chain's name is the
        // token's ticker, and the id is a contract's.
        stored("near-intents-arb-token", {
          counterpartChain: "ARB",
          counterpartAsset: "ARB",
          counterpartAssetId: "nep141:arb-0x912ce59144191c1204e64559fe8253a0e49e6548.omft.near",
        }),
        stored("near-intents-op-token", {
          counterpartChain: "OP",
          counterpartAsset: "OP",
          counterpartAssetId: "nep245:v2_1.omni.hot.tg:10_vLAiSt9KfUGKpw5cD3vsSyNYBo7",
        }),
        // A legacy native row whose id the intents phase filled before natives ran: still native.
        stored("near-intents-base-id", {
          counterpartChain: "BASE",
          counterpartAsset: "BASE",
          counterpartAssetId: "nep141:base.omft.near",
        }),
        stored("near-intents-arb-1cs", {
          counterpartChain: "ARB",
          counterpartAsset: "ARB",
          counterpartAssetId: "1cs_v1:arb:native:coin",
        }),
      ]);
      const dry = await repairNativeLabels(pool, false);
      expect(dry.byChain.map((c) => [c.chain, c.rows])).toEqual([
        ["ARB", 2],
        ["BASE", 2],
        ["TRON", 1],
      ]);
      await repairNativeLabels(pool, true);
      expect((await row("near-intents-arb-token")).counterpart_asset).toBe("ARB");
      expect((await row("near-intents-op-token")).counterpart_asset).toBe("OP");
      expect((await row("near-intents-base-id")).counterpart_asset).toBe("ETH");
      expect((await row("near-intents-arb-1cs")).counterpart_asset).toBe("ETH");
      const again = await repairNativeLabels(pool, true);
      expect(again.rewritten).toBe(0);
      expect(again.byChain).toEqual([]);
      expect((await row("near-intents-arb-token")).counterpart_asset).toBe("ARB");
      expect((await row("near-intents-op-token")).counterpart_asset).toBe("OP");
    });

    it("relabels Intents rows only, and a second run finds nothing", async () => {
      await repairNativeLabels(pool, true);
      expect((await row("near-intents-base")).counterpart_asset).toBe("ETH");
      expect((await row("near-intents-arb")).counterpart_asset).toBe("ETH");
      expect((await row("near-intents-tron")).counterpart_asset).toBe("TRX");
      expect((await row("near-intents-btc")).counterpart_asset).toBe("BTC");
      expect((await row("thorchain-x")).counterpart_asset).toBe("ARB");
      expect((await repairNativeLabels(pool, true)).rewritten).toBe(0);
    });
  });

  describe("intents", () => {
    const log = () => undefined;
    const deps = (fetchPage: ReturnType<typeof fakeVenue>["fetchPage"], commit: boolean) => ({
      pool,
      fetchPage,
      commit,
      maxPages: 100,
      allIds: false,
      log,
    });

    beforeEach(async () => {
      await store.upsert([
        // Once "SOL asset": the venue's list names it USDC.
        stored("near-intents-h1", { timestamp: T0 }),
        // BNB Chain's coin, once "NEAR asset" on chain NEAR.
        stored("near-intents-h2", {
          timestamp: T0 - 100,
          counterpartChain: "NEAR",
          counterpartAsset: "NEAR asset",
        }),
        // Already named: gains its id, keeps its label.
        stored("near-intents-h3", {
          timestamp: T0 - 200,
          counterpartChain: "ETH",
          counterpartAsset: "ETH",
        }),
        // Disagrees with the venue on its time: another crossing under the same id, refused.
        stored("near-intents-h4", { timestamp: T0 - 299 }),
        // Unnamed and older than every page: the oldest placeholder, which bounds the walk.
        stored("near-intents-h9", { timestamp: T0 - 10_000 }),
      ]);
    });

    const PAGES = [
      [
        venueRow("h1", SOL_USDC, T0),
        venueRow("h2", "nep141:bnb.omdep.near", T0 - 100),
        venueRow("h3", "nep141:eth.omft.near", T0 - 200),
      ],
      [
        venueRow("h4", SOL_USDC, T0 - 300),
        venueRow("h5", SOL_USDC, T0 - 400), // not stored: skipped
        venueRow("h9", "nep141:sol-unlisted.omft.near", T0 - 10_000),
      ],
      [venueRow("h10", SOL_USDC, T0 - 20_000)],
      [venueRow("h11", SOL_USDC, T0 - 30_000)],
    ];

    it("writes nothing on a dry run, cursor included", async () => {
      const venue = fakeVenue(PAGES);
      const r = await repairIntentsDirection(deps(venue.fetchPage, false), "in");
      expect(r.relabelled).toBe(2);
      expect(r.refused).toEqual(["near-intents-h4"]);
      expect((await row("near-intents-h1")).counterpart_asset).toBe("SOL asset");
      const state = await pool.query(`SELECT count(*)::int AS n FROM ingest_state`);
      expect(state.rows[0].n).toBe(0);
    });

    it("names what the venue now names, fills ids, refuses a disagreement, and stops past the oldest placeholder", async () => {
      const venue = fakeVenue(PAGES);
      const r = await repairIntentsDirection(deps(venue.fetchPage, true), "in");

      expect(await row("near-intents-h1")).toMatchObject({
        counterpart_chain: "SOL",
        counterpart_asset: "USDC",
        counterpart_asset_id: SOL_USDC,
      });
      expect(await row("near-intents-h2")).toMatchObject({
        counterpart_chain: "BSC",
        counterpart_asset: "BNB",
      });
      expect(await row("near-intents-h3")).toMatchObject({
        counterpart_asset: "ETH",
        counterpart_asset_id: "nep141:eth.omft.near",
      });
      // Refused: left exactly as it was.
      expect(await row("near-intents-h4")).toMatchObject({
        counterpart_asset: "SOL asset",
        counterpart_asset_id: null,
      });
      // Still unnamed, honestly, with its id stored for a later list.
      expect(await row("near-intents-h9")).toMatchObject({
        counterpart_asset: "SOL asset",
        counterpart_asset_id: "nep141:sol-unlisted.omft.near",
      });
      expect(r).toMatchObject({ relabelled: 2, stillUnnamed: 1, stop: "past-oldest-placeholder" });
      // The walk ends on the first page reaching past the oldest placeholder (a tie at its
      // instant may sit on the next page), and the page after is never read.
      expect(venue.asked).toHaveLength(3);
    });

    it("resumes from its saved cursor and is idempotent", async () => {
      const first = fakeVenue(PAGES);
      await repairIntentsDirection({ ...deps(first.fetchPage, true), maxPages: 1 }, "in");
      const second = fakeVenue(PAGES);
      const r = await repairIntentsDirection(deps(second.fetchPage, true), "in");
      expect(second.asked[0]).toEqual({ lastDepositAddress: "page-1", lastDepositMemo: "" });
      expect(r.done).toBe(true);
      // A finished direction is skipped.
      const third = fakeVenue(PAGES);
      await repairIntentsDirection(deps(third.fetchPage, true), "in");
      expect(third.asked).toHaveLength(0);
    });

    it("keeps a finished placeholder walk from blocking an all-ids walk", async () => {
      await repairIntentsDirection(deps(fakeVenue(PAGES).fetchPage, true), "in");
      const all = fakeVenue(PAGES);
      const r = await repairIntentsDirection({ ...deps(all.fetchPage, true), allIds: true }, "in");
      expect(all.asked).toHaveLength(PAGES.length);
      expect(r.stop).toBe("end-of-history");
    });

    it("stops, writing nothing for the page, when most stored rows disagree with the venue", async () => {
      await pool.query(`UPDATE crosschain_transfer SET timestamp = timestamp + 1`);
      const venue = fakeVenue(PAGES);
      const r = await repairIntentsDirection(deps(venue.fetchPage, true), "in");
      expect(r.stop).toBe("mismatch");
      expect((await row("near-intents-h1")).counterpart_asset_id).toBeNull();
    });
  });
  describe("the leg pointers", () => {
    it("fills a missing txid and deposit address, never replaces one, and ignores a revised amount", async () => {
      await store.upsert([
        // The venue now reports a revised amount: still the same crossing.
        stored("near-intents-p1", { zecAmountZat: 100_700_000 }),
        stored("near-intents-p2", {
          timestamp: T0 - 100,
          zcashTxid: "11".repeat(32),
          venueDepositAddress: "dep-kept",
        }),
      ]);
      const page = [
        [
          { ...venueRow("p1", SOL_USDC, T0), destinationChainTxHashes: ["AA".repeat(32)] },
          venueRow("p2", SOL_USDC, T0 - 100),
        ],
      ];
      const r = await repairIntentsDirection(
        {
          pool,
          fetchPage: fakeVenue(page).fetchPage,
          commit: true,
          maxPages: 10,
          allIds: true,
          log: () => undefined,
        },
        "in",
      );
      expect(r.refused).toEqual([]);
      expect(r.legsFilled).toBe(1);
      const legs = async (id: string) =>
        (
          await pool.query(
            `SELECT zcash_txid, venue_deposit_address, zec_amount_zat::bigint AS zat
               FROM crosschain_transfer WHERE id = $1`,
            [id],
          )
        ).rows[0];
      expect(await legs("near-intents-p1")).toMatchObject({
        zcash_txid: "aa".repeat(32),
        venue_deposit_address: "dep-p1",
        zat: 100_700_000,
      });
      expect(await legs("near-intents-p2")).toMatchObject({
        zcash_txid: "11".repeat(32),
        venue_deposit_address: "dep-kept",
      });
    });
  });
  describe("an outbound amount the venue revised", () => {
    const outRow = (h: string, at: number, zat: number, txid: string) => ({
      ...venueRow(h, "nep141:zec.omft.near", at),
      destinationAsset: SOL_USDC,
      amountIn: String(zat),
      amountInUsd: "390",
      amountOut: "10000000",
      amountOutFormatted: "10",
      depositType: "ORIGIN_CHAIN",
      originChainTxHashes: [txid],
    });

    it("takes the swapped figure below a stored deposit, refuses any other shape, and fills only a Zcash txid", async () => {
      await store.upsert([
        // Stored the full deposit; the venue now reports what it swapped.
        stored("near-intents-o1", { direction: "out", zecAmountZat: 101_000_000 }),
        // The venue reports more than the deposit: not a refund, not taken.
        stored("near-intents-o2", { direction: "out", timestamp: T0 - 100 }),
        // Far below: a different shape, not taken.
        stored("near-intents-o3", {
          direction: "out",
          timestamp: T0 - 200,
          zecAmountZat: 200_000_000,
        }),
      ]);
      const page = [
        [
          outRow("o1", T0, 100_000_000, "CC".repeat(32)),
          outRow("o2", T0 - 100, 100_500_000, "dd".repeat(32)),
          // A NEAR hash where the Zcash txid belongs: never stored as one.
          outRow("o3", T0 - 200, 100_000_000, "8XnFtyyhUA4ZZzvVQVGySjWW4yvBFZ3uZPAXAgxJHTGK"),
        ],
      ];
      const r = await repairIntentsDirection(
        {
          pool,
          fetchPage: fakeVenue(page).fetchPage,
          commit: true,
          maxPages: 10,
          allIds: true,
          log: () => undefined,
        },
        "out",
      );
      expect(r).toMatchObject({ outRevised: 1, outRevisedZat: -1_000_000, outRevisionsRefused: 2 });
      const got = async (id: string) =>
        (
          await pool.query(
            `SELECT zec_amount_zat::bigint AS zat, usd_value_at_swap AS usd, zcash_txid
               FROM crosschain_transfer WHERE id = $1`,
            [id],
          )
        ).rows[0];
      expect(await got("near-intents-o1")).toMatchObject({
        zat: 100_000_000,
        usd: 390,
        zcash_txid: "cc".repeat(32),
      });
      expect(await got("near-intents-o2")).toMatchObject({ zat: 100_000_000 });
      expect(await got("near-intents-o3")).toMatchObject({ zat: 200_000_000, zcash_txid: null });
    });
  });
});
