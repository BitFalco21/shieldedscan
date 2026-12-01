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
      expect(r.rewritten).toBe(3);
      expect((await row("near-intents-base")).counterpart_asset).toBe("BASE");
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
        // Disagrees with the venue on its amount: refused.
        stored("near-intents-h4", { timestamp: T0 - 300, zecAmountZat: 1 }),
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

    it("stops, writing nothing for the page, when most stored rows disagree with the venue", async () => {
      await pool.query(`UPDATE crosschain_transfer SET zec_amount_zat = 7`);
      const venue = fakeVenue(PAGES);
      const r = await repairIntentsDirection(deps(venue.fetchPage, true), "in");
      expect(r.stop).toBe("mismatch");
      expect((await row("near-intents-h1")).counterpart_asset_id).toBeNull();
    });
  });
});
