import type { Pool } from "pg";
import { type CrossChainTransfer, NATIVE_COIN_BY_CHAIN, assetTickerIsKnown } from "@/domain";
import type { IntentsCursor, IntentsPage } from "./venues";

/**
 * Relabels stored NEAR Intents crossings whose counterpart token was mislabelled or unnamed.
 *
 * Two phases, each a dry run unless `commit`:
 *
 *  - `natives`: pure SQL. The parser once named a chain's own coin after its chain
 *    (`nep141:base.omft.near` → `BASE`), so native ETH on Base read "BASE" and on Arbitrum "ARB" —
 *    also a real, different token. Every (chain, chain) pair whose coin `NATIVE_COIN_BY_CHAIN`
 *    names otherwise is rewritten to that coin. Intents rows only: Midgard never had the bug.
 *  - `intents`: re-reads the venue's history, newest first, and for each crossing it returns that
 *    is stored under the same id fills `counterpart_asset_id` and, where the stored label is a
 *    placeholder (`"<CHAIN> asset"`), the label, chain and wrapped flag the parser now resolves.
 *    It also fills a missing Zcash txid and venue deposit address, which is what lets
 *    `crosschain-chain-amounts.ts` find an old payout on chain. The ZEC amount is not part of a
 *    crossing's identity, because the venue revises it: into Zcash the chain settles it (that
 *    phase); out of Zcash the venue's revised figure is taken when it is the shape of a refunded
 *    excess, below the stored deposit by at most `MAX_OUT_REVISION`. A stored row whose direction
 *    or timestamp disagrees with the venue's is refused, never rewritten; a page where most rows
 *    disagree stops the run.
 *
 * Resumable: the walk's cursor is saved after every committed page, per mode and direction, and a
 * finished walk is skipped. Idempotent: the natives phase touches only rows with no id or a native
 * coin's id, so a token the parser or the intents phase named (`(ARB, "ARB")`, the ARB token)
 * survives any number of re-runs; the intents phase only replaces placeholders and fills nulls.
 */

/** One stored row, as much of it as the repair compares and rewrites. */
interface StoredRow {
  id: string;
  direction: string;
  zec_amount_zat: string;
  timestamp: string;
  counterpart_chain: string;
  counterpart_asset: string;
  counterpart_is_synthetic: boolean;
  counterpart_asset_id: string | null;
  zcash_txid: string | null;
  venue_deposit_address: string | null;
}

/** A chain whose coin the parser once stored under the chain's own name, and the coin. */
export interface NativeRelabel {
  chain: string;
  coin: string;
}

/** Every (chain, chain) label the native-coin bug can have produced, with its true coin. */
export function nativeRelabels(): NativeRelabel[] {
  return Object.entries(NATIVE_COIN_BY_CHAIN)
    .filter(([chain, coin]) => chain.toUpperCase() !== coin.toUpperCase())
    .map(([chain, coin]) => ({ chain, coin }))
    .sort((a, b) => a.chain.localeCompare(b.chain));
}

export interface NativePhaseResult {
  /** Rows per chain that carry the chain's own name as their asset. */
  byChain: { chain: string; coin: string; rows: number; zecAmountZat: number }[];
  rewritten: number;
}

/**
 * A row's id is either absent (stored before ids were kept) or the venue's spelling of a chain's
 * own coin. Only such a row can be the bug: since the parser keeps ids, `(ARB, "ARB")` with a
 * contract id is the real ARB token, `(OP, "OP")` the OP token, and they must survive a re-run.
 * The three shapes are `isNativeId`'s in `intents-tokens.ts`.
 */
export const NATIVE_ASSET_ID_PATTERN =
  "^((1cs_v1:near:)?nep141:[a-z0-9]+\\.om(ft|dep)\\.near|1cs_v1:[a-z0-9]+:native:coin|nep245:v2_1\\.omni\\.hot\\.tg:[0-9]+_1{20})$";

const NATIVE_ROWS = `protocol = 'near-intents'
          AND counterpart_asset = counterpart_chain
          AND (counterpart_asset_id IS NULL OR counterpart_asset_id ~ $2)`;

/**
 * The native-coin relabel. Counts first, so a dry run prints exactly what a commit would change;
 * a dry run runs only the count, and takes no row lock on the live table.
 */
export async function repairNativeLabels(pool: Pool, commit: boolean): Promise<NativePhaseResult> {
  const pairs = nativeRelabels();
  const coinOf = new Map(pairs.map((p) => [p.chain, p.coin]));
  const { rows } = await pool.query<{ chain: string; rows: string; zat: string }>(
    `SELECT counterpart_chain AS chain, count(*)::bigint AS rows,
            COALESCE(sum(zec_amount_zat), 0)::bigint AS zat
       FROM crosschain_transfer
      WHERE ${NATIVE_ROWS}
        AND counterpart_chain = ANY($1)
      GROUP BY 1 ORDER BY 1`,
    [pairs.map((p) => p.chain), NATIVE_ASSET_ID_PATTERN],
  );
  const byChain = rows.map((r) => ({
    chain: r.chain,
    coin: coinOf.get(r.chain) as string,
    rows: Number(r.rows),
    zecAmountZat: Number(r.zat),
  }));
  if (!commit) return { byChain, rewritten: 0 };

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let rewritten = 0;
    for (const p of pairs) {
      const res = await client.query(
        `UPDATE crosschain_transfer
            SET counterpart_asset = $3, updated_at = $4
          WHERE ${NATIVE_ROWS}
            AND counterpart_chain = $1`,
        [p.chain, NATIVE_ASSET_ID_PATTERN, p.coin, Math.floor(Date.now() / 1000)],
      );
      rewritten += res.rowCount ?? 0;
    }
    await client.query("COMMIT");
    return { byChain, rewritten };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** What one direction's walk did. */
export interface IntentsPhaseResult {
  direction: "in" | "out";
  pages: number;
  /** Venue crossings seen, stored or not. */
  seen: number;
  /** Stored rows that gained an asset id. */
  idsFilled: number;
  /** Stored rows whose placeholder label was replaced (label, chain or wrapped flag). */
  relabelled: number;
  /** Stored rows still unnamed after the re-read: the venue lists no ticker for them. */
  stillUnnamed: number;
  /** Stored rows that gained a Zcash txid or a venue deposit address. */
  legsFilled: number;
  /** Outbound rows that took the venue's revised (swapped) amount, and the zatoshis that moved. */
  outRevised: number;
  outRevisedZat: number;
  /** Outbound rows whose venue figure differs in a shape this walk does not take. */
  outRevisionsRefused: number;
  /** Stored rows that disagreed with the venue and were left alone. */
  refused: string[];
  done: boolean;
  /** Why the walk stopped. */
  stop: "end-of-history" | "past-oldest-placeholder" | "page-limit" | "mismatch" | "complete";
}

interface WalkState {
  cursor: IntentsCursor | null;
  done: boolean;
  pages: number;
}

export interface IntentsRepairDeps {
  pool: Pool;
  /** One page of the venue's history, older than `cursor`; paced and retried by the caller. */
  fetchPage: (direction: "in" | "out", cursor: IntentsCursor | null) => Promise<IntentsPage>;
  commit: boolean;
  /** Pages this run may read per direction. */
  maxPages: number;
  /** Walk all of history, filling every row's asset id, not only to the oldest placeholder. */
  allIds: boolean;
  log: (message: string) => void;
}

/** A Zcash transaction id; the venue's field sometimes holds a NEAR hash instead. */
const ZCASH_TXID = /^[0-9a-f]{64}$/;

/**
 * The largest drop from a stored outbound deposit to the venue's revised figure taken as a
 * refunded excess. Measured (2026-12-02): stored deposits sit up to ~2% above the venue's revised
 * figure, and the one traced surplus came back as a refund.
 */
export const MAX_OUT_REVISION = 0.05;

/** A page where more than this share of the stored rows disagree is a parser regression. */
const MISMATCH_STOP_SHARE = 0.5;

/**
 * Keyed by mode as well as direction: a placeholder walk is done once it passes the oldest unnamed
 * row, which says nothing about whether an all-ids walk has read the rest of history.
 */
const stateKey = (direction: "in" | "out", allIds: boolean) =>
  `repair:intents-assets-v2:${allIds ? "all-ids" : "placeholders"}:${direction}`;

/** The oldest stored placeholder still lacking an id, the point past which a walk is done. */
async function oldestUnresolved(pool: Pool, direction: "in" | "out"): Promise<number | null> {
  const { rows } = await pool.query<{ at: string | null }>(
    `SELECT min(timestamp)::bigint AS at FROM crosschain_transfer
      WHERE protocol = 'near-intents' AND direction = $1
        AND counterpart_asset LIKE '% %' AND counterpart_asset_id IS NULL`,
    [direction],
  );
  return rows[0]?.at === null || rows[0]?.at === undefined ? null : Number(rows[0].at);
}

/**
 * Whether a stored row is the same crossing the venue now describes under its id. Not the amount:
 * the venue revises it after settlement, so a revised amount is still the same crossing.
 */
function sameCrossing(stored: StoredRow, venue: CrossChainTransfer): boolean {
  return stored.direction === venue.direction && Number(stored.timestamp) === venue.timestamp;
}

/** One direction's walk. */
export async function repairIntentsDirection(
  deps: IntentsRepairDeps,
  direction: "in" | "out",
): Promise<IntentsPhaseResult> {
  const saved = (
    await deps.pool.query<{ state: WalkState }>(`SELECT state FROM ingest_state WHERE key = $1`, [
      stateKey(direction, deps.allIds),
    ])
  ).rows[0]?.state;
  const result: IntentsPhaseResult = {
    direction,
    pages: 0,
    seen: 0,
    idsFilled: 0,
    relabelled: 0,
    stillUnnamed: 0,
    legsFilled: 0,
    outRevised: 0,
    outRevisedZat: 0,
    outRevisionsRefused: 0,
    refused: [],
    done: saved?.done ?? false,
    stop: "complete",
  };
  if (saved?.done) return result;

  let cursor = saved?.cursor ?? null;
  let totalPages = saved?.pages ?? 0;
  const horizon = deps.allIds ? null : await oldestUnresolved(deps.pool, direction);
  if (!deps.allIds && horizon === null) {
    result.stop = "past-oldest-placeholder";
    deps.log(`[${direction}] no unnamed rows lack an id; nothing to walk`);
    return result;
  }

  for (;;) {
    if (result.pages >= deps.maxPages) {
      result.stop = "page-limit";
      return result;
    }
    const page = await deps.fetchPage(direction, cursor);
    result.pages += 1;
    totalPages += 1;
    result.seen += page.transfers.length;

    const ids = page.transfers.map((t) => t.id);
    const { rows } = await deps.pool.query<StoredRow>(
      `SELECT id, direction, zec_amount_zat, timestamp, counterpart_chain, counterpart_asset,
              counterpart_is_synthetic, counterpart_asset_id, zcash_txid, venue_deposit_address
         FROM crosschain_transfer WHERE id = ANY($1)`,
      [ids],
    );
    const stored = new Map(rows.map((r) => [r.id, r]));

    const updates: {
      id: string;
      assetId: string;
      storedLabel: string;
      relabel: CrossChainTransfer | null;
      /** The venue's leg pointers, written only where the stored row has none. */
      txid: string | null;
      depositAddress: string | null;
      /** An outbound revision: the venue's swapped amount and its USD, over the stored deposit. */
      outAmount: { storedZat: number; zat: number; usd: number | null } | null;
    }[] = [];
    let mismatched = 0;
    for (const venue of page.transfers) {
      const row = stored.get(venue.id);
      if (row === undefined || !venue.counterpartAssetId) continue;
      if (!sameCrossing(row, venue)) {
        mismatched += 1;
        result.refused.push(venue.id);
        continue;
      }
      const placeholder = !assetTickerIsKnown(row.counterpart_asset);
      const relabel =
        placeholder &&
        (row.counterpart_asset !== venue.counterpartAsset ||
          row.counterpart_chain !== venue.counterpartChain ||
          row.counterpart_is_synthetic !== venue.counterpartIsSynthetic)
          ? venue
          : null;
      // Only a Zcash txid: some venue rows carry a NEAR hash in that field.
      const txid =
        row.zcash_txid === null && venue.zcashTxid !== null && ZCASH_TXID.test(venue.zcashTxid)
          ? venue.zcashTxid
          : null;
      const storedZat = Number(row.zec_amount_zat);
      let outAmount: (typeof updates)[number]["outAmount"] = null;
      if (row.direction === "out" && storedZat !== venue.zecAmountZat) {
        const drop = storedZat - venue.zecAmountZat;
        if (drop > 0 && drop <= storedZat * MAX_OUT_REVISION) {
          outAmount = { storedZat, zat: venue.zecAmountZat, usd: venue.usdValueAtSwap };
          result.outRevised += 1;
          result.outRevisedZat += -drop;
        } else {
          result.outRevisionsRefused += 1;
        }
      }
      const depositAddress = row.venue_deposit_address === null ? venue.venueDepositAddress : null;
      if (
        relabel === null &&
        txid === null &&
        depositAddress === null &&
        outAmount === null &&
        row.counterpart_asset_id === venue.counterpartAssetId
      ) {
        continue;
      }
      updates.push({
        id: venue.id,
        assetId: venue.counterpartAssetId,
        storedLabel: row.counterpart_asset,
        relabel,
        txid,
        depositAddress,
        outAmount,
      });
      if (txid !== null || depositAddress !== null) result.legsFilled += 1;
      if (row.counterpart_asset_id === null) result.idsFilled += 1;
      if (relabel !== null) result.relabelled += 1;
      if (placeholder && !assetTickerIsKnown(venue.counterpartAsset)) result.stillUnnamed += 1;
    }

    if (stored.size > 0 && mismatched / stored.size > MISMATCH_STOP_SHARE) {
      result.stop = "mismatch";
      deps.log(
        `[${direction}] STOP: ${mismatched} of ${stored.size} stored rows on page ${totalPages} ` +
          `disagree with the venue; nothing written for this page`,
      );
      return result;
    }

    const oldest = page.transfers.reduce(
      (m, t) => (t.timestamp > 0 ? Math.min(m, t.timestamp) : m),
      Number.POSITIVE_INFINITY,
    );
    const endOfHistory = page.rawCount === 0 || page.next === null;
    // Strictly older: a crossing at the horizon's own instant may sit on the next page.
    const pastHorizon = horizon !== null && oldest < horizon;
    const finished = endOfHistory || pastHorizon;

    if (deps.commit) {
      const client = await deps.pool.connect();
      try {
        await client.query("BEGIN");
        for (const u of updates) {
          // Guarded on the label still being the one compared, so a poller upsert in between wins.
          await client.query(
            `UPDATE crosschain_transfer
                SET counterpart_asset_id = $2,
                    counterpart_asset = COALESCE($3, counterpart_asset),
                    counterpart_chain = COALESCE($4, counterpart_chain),
                    counterpart_is_synthetic = COALESCE($5, counterpart_is_synthetic),
                    zcash_txid = COALESCE(zcash_txid, $8),
                    venue_deposit_address = COALESCE(venue_deposit_address, $9),
                    zec_amount_zat = COALESCE($10, zec_amount_zat),
                    usd_value_at_swap = CASE WHEN $10::bigint IS NULL THEN usd_value_at_swap
                                             ELSE COALESCE($11, usd_value_at_swap) END,
                    updated_at = $6
              WHERE id = $1 AND counterpart_asset = $7
                AND zec_amount_zat = COALESCE($12, zec_amount_zat)`,
            [
              u.id,
              u.assetId,
              u.relabel?.counterpartAsset ?? null,
              u.relabel?.counterpartChain ?? null,
              u.relabel?.counterpartIsSynthetic ?? null,
              Math.floor(Date.now() / 1000),
              u.storedLabel,
              u.txid,
              u.depositAddress,
              u.outAmount?.zat ?? null,
              u.outAmount?.usd ?? null,
              u.outAmount?.storedZat ?? null,
            ],
          );
        }
        const state: WalkState = { cursor: page.next, done: finished, pages: totalPages };
        await client.query(
          `INSERT INTO ingest_state (key, state, updated_at) VALUES ($1, $2, $3)
           ON CONFLICT (key) DO UPDATE SET state = EXCLUDED.state, updated_at = EXCLUDED.updated_at`,
          [stateKey(direction, deps.allIds), JSON.stringify(state), Math.floor(Date.now() / 1000)],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    }
    deps.log(
      `[${direction}] page ${totalPages}: ${page.rawCount} rows, ${page.transfers.length} crossings, ` +
        `${updates.length} to update, ${mismatched} refused`,
    );

    cursor = page.next;
    if (finished) {
      result.done = deps.commit;
      result.stop = endOfHistory ? "end-of-history" : "past-oldest-placeholder";
      return result;
    }
  }
}
