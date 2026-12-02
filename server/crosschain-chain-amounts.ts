import type { Pool } from "pg";

/**
 * A NEAR Intents crossing INTO Zcash: its ZEC amount, set from the payout on chain.
 *
 * The venue's figure for a payout never quite equals what the user received on Zcash: rows
 * stored before late August 2026 carry the quote, up to a few percent either way, and later
 * payouts run a fixed few thousand zatoshis above the venue's figure. Wherever our index can see
 * the payout, the payout is the amount:
 *
 * - to a transparent address: what the leg's transaction paid that address;
 * - to a shielded address: the transparent value the payout moved into the shielded pools
 *   (inputs minus outputs minus fee). The venue pays from a transparent vault, so this is the
 *   payout when the transaction paid one recipient.
 *
 * Out of Zcash the venue's figure stands: a deposit can exceed what was swapped, and the excess
 * is refunded (measured: a 115,164 zat surplus came back, 25,000 short, nine blocks later), so
 * the deposit on chain overstates what crossed. `repair-crosschain-assets.ts` takes the venue's
 * revised figure for those.
 *
 * A row keeps the venue's figure when the chain cannot state the payout, when another crossing
 * names the same transaction (refused conservatively, though an address-scoped read could
 * isolate one), or when the payout is further from the venue's figure than a revision measured
 * (`judgeChainAmount`): that is a wrong pointer or a split payout, not a revision. The USD figure
 * keeps the venue's price, applied to the amount. A checked row is marked
 * `zec_amount_basis = 'chain'`; the poller's upsert keeps its amount while it names the same
 * transaction and address.
 */

/**
 * The widest gaps accepted as a revision, measured over all inbound history (2026-12-02): stored
 * quotes sit within about 2% either way of the payout, a tail runs up to 5% high, and almost none
 * run more than 2% low — the side a split payout read from its first transaction would fall on.
 * Below the absolute allowance a fixed per-payout gap passes whatever the crossing's size.
 */
export const MAX_GAP_UP = 0.05;
export const MAX_GAP_DOWN = 0.02;
export const ABSOLUTE_ALLOWANCE_ZAT = 20_000;

export type ChainAmountVerdict = "same" | "corrected" | "no-leg" | "shared-txid" | "too-far";

/** What the chain says about one stored amount. */
export function judgeChainAmount(
  storedZat: number,
  chainZat: number | null,
  sharedTxid: boolean,
): ChainAmountVerdict {
  if (sharedTxid) return "shared-txid";
  if (chainZat === null || chainZat <= 0) return "no-leg";
  if (chainZat === storedZat) return "same";
  const gap = chainZat - storedZat;
  if (Math.abs(gap) <= ABSOLUTE_ALLOWANCE_ZAT) return "corrected";
  const limit = storedZat * (gap > 0 ? MAX_GAP_UP : MAX_GAP_DOWN);
  return Math.abs(gap) <= limit ? "corrected" : "too-far";
}

/** The payout as the chain states it; NULL where it cannot. One row per candidate crossing. */
const CANDIDATES_SQL = (basisFilter: string) => `
  SELECT c.id, c.zec_amount_zat::bigint AS zat, c.zcash_address_kind AS kind,
         (SELECT count(*) FROM crosschain_transfer s
           WHERE s.zcash_txid = c.zcash_txid AND s.protocol = 'near-intents'
             AND s.status = 'completed') > 1 AS shared,
         (CASE
            WHEN c.zcash_address_kind = 'transparent' THEN
              (SELECT sum(o.value_zat) FROM tx_transparent_io o
                WHERE o.txid = c.zcash_txid AND o.io = 'out' AND o.address = c.zcash_address)
            WHEN c.zcash_address_kind IN ('unified', 'sapling') THEN
              (SELECT CASE WHEN bool_or(i.value_zat IS NULL) OR count(i.txid) = 0
                             OR max(t.fee_zat) IS NULL THEN NULL
                           ELSE sum(i.value_zat) - max(t.fee_zat)
                                - (SELECT COALESCE(sum(value_zat), 0) FROM tx_transparent_io
                                    WHERE txid = c.zcash_txid AND io = 'out')
                      END
                 FROM tx t LEFT JOIN tx_transparent_io i ON i.txid = t.txid AND i.io = 'in'
                WHERE t.txid = c.zcash_txid)
          END)::bigint AS chain
    FROM crosschain_transfer c
   WHERE c.protocol = 'near-intents' AND c.status = 'completed' AND c.direction = 'in'
     AND c.zcash_txid IS NOT NULL
     AND ${basisFilter}
     AND c.id > $1 AND ($2::bigint IS NULL OR c.timestamp >= $2)
   ORDER BY c.id
   LIMIT $3`;

interface CandidateRow {
  id: string;
  zat: string;
  kind: string | null;
  shared: boolean;
  chain: string | null;
}

export interface ChainAmountOptions {
  commit: boolean;
  /** Only crossings at or after this unix second; null for all of history. */
  since: number | null;
  batchSize?: number;
  /** Called after each batch with its duration; "abort" ends the run cleanly. */
  afterBatch?: (workedMs: number) => Promise<"continue" | "abort">;
  /** Runs between a batch's read and its write; tests use it to move a row in between. */
  beforeWrite?: () => Promise<void>;
  log?: (message: string) => void;
}

/** Signed gap buckets for the report: chain minus stored, as a share of stored. */
function bucket(stored: number, chain: number): string {
  const gap = chain - stored;
  if (gap === 0) return "0";
  if (Math.abs(gap) <= ABSOLUTE_ALLOWANCE_ZAT) return `±${ABSOLUTE_ALLOWANCE_ZAT}zat`;
  const pct = (Math.abs(gap) / stored) * 100;
  const band = pct < 0.5 ? "<0.5%" : pct < 1 ? "<1%" : pct < 2 ? "<2%" : pct < 5 ? "<5%" : ">=5%";
  return `${gap > 0 ? "+" : "-"}${band}`;
}

export interface ChainAmountResult {
  seen: number;
  verdicts: Record<ChainAmountVerdict, number>;
  /** Rows the commit actually changed; a row locked or moved in between is left for a later pass. */
  written: number;
  /** Chain minus stored, over corrected rows. Mixed signs: never a sanity total. */
  deltaZat: number;
  /** Signed gap counts per path (`transparent`, `shielded`). */
  gaps: Record<string, Record<string, number>>;
  /** The widest accepted corrections and a few refused-as-too-far rows, for reading. */
  widest: { id: string; stored: number; chain: number }[];
  farSamples: { id: string; stored: number; chain: number }[];
  stop: "complete" | "aborted";
}

/** Whether the column marking a checked amount exists yet (it arrives with the API image). */
async function hasBasisColumn(pool: Pool): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT 1 FROM information_schema.columns
      WHERE table_name = 'crosschain_transfer' AND column_name = 'zec_amount_basis'`,
  );
  return rows.length > 0;
}

/**
 * One pass over inbound NEAR Intents crossings whose amount is still the venue's. A dry run
 * writes nothing; a commit writes batch by batch. Each write locks its rows with SKIP LOCKED, so
 * it never waits on (or deadlocks with) the poller's upsert, and is guarded on the stored amount
 * still being the one read; a row skipped either way is checked again on the next pass.
 */
export async function reconcileChainAmounts(
  pool: Pool,
  options: ChainAmountOptions,
): Promise<ChainAmountResult> {
  const log = options.log ?? (() => undefined);
  const batchSize = options.batchSize ?? 1_000;
  const basis = await hasBasisColumn(pool);
  if (options.commit && !basis) {
    throw new Error("crosschain_transfer.zec_amount_basis is missing: deploy the API image first");
  }
  const sql = CANDIDATES_SQL(basis ? "c.zec_amount_basis = 'venue'" : "TRUE");

  const result: ChainAmountResult = {
    seen: 0,
    verdicts: { same: 0, corrected: 0, "no-leg": 0, "shared-txid": 0, "too-far": 0 },
    written: 0,
    deltaZat: 0,
    gaps: {},
    widest: [],
    farSamples: [],
    stop: "complete",
  };
  const widest = (r: { stored: number; chain: number }) => Math.abs(r.chain - r.stored) / r.stored;

  let after = "";
  for (;;) {
    const started = Date.now();
    const { rows } = await pool.query<CandidateRow>(sql, [after, options.since, batchSize]);
    if (rows.length === 0) break;
    after = rows[rows.length - 1]!.id;

    const write: { id: string; chain: number; stored: number }[] = [];
    for (const r of rows) {
      result.seen += 1;
      const stored = Number(r.zat);
      const chain = r.chain === null ? null : Number(r.chain);
      const verdict = judgeChainAmount(stored, chain, r.shared);
      result.verdicts[verdict] += 1;
      if (chain !== null && chain > 0 && !r.shared) {
        const path = r.kind === "transparent" ? "transparent" : "shielded";
        const counts = (result.gaps[path] ??= {});
        const b = bucket(stored, chain);
        counts[b] = (counts[b] ?? 0) + 1;
      }
      if (verdict === "too-far" && result.farSamples.length < 10 && chain !== null) {
        result.farSamples.push({ id: r.id, stored, chain });
      }
      if (verdict === "corrected") {
        result.deltaZat += chain! - stored;
        result.widest.push({ id: r.id, stored, chain: chain! });
        result.widest.sort((a, b) => widest(b) - widest(a));
        result.widest.length = Math.min(result.widest.length, 10);
      }
      if (verdict === "corrected" || verdict === "same") {
        write.push({ id: r.id, chain: chain!, stored });
      }
    }

    if (options.commit && write.length > 0) {
      await options.beforeWrite?.();
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const res = await client.query(
          `WITH u AS (
             SELECT * FROM unnest($1::text[], $2::bigint[], $3::bigint[]) AS u(id, chain, stored)
           ), locked AS (
             SELECT c.id FROM crosschain_transfer c JOIN u ON u.id = c.id
              WHERE c.zec_amount_basis = 'venue' AND c.zec_amount_zat = u.stored
              ORDER BY c.id FOR UPDATE OF c SKIP LOCKED
           )
           UPDATE crosschain_transfer c
              SET zec_amount_zat = u.chain,
                  -- The venue's price applied to the payout; untouched where nothing changed.
                  usd_value_at_swap = CASE WHEN u.chain = c.zec_amount_zat THEN c.usd_value_at_swap
                                           ELSE c.usd_value_at_swap * u.chain::double precision
                                                / NULLIF(c.zec_amount_zat, 0) END,
                  zec_amount_basis = 'chain',
                  updated_at = $4
             FROM u JOIN locked l ON l.id = u.id
            WHERE c.id = u.id`,
          [
            write.map((w) => w.id),
            write.map((w) => w.chain),
            write.map((w) => w.stored),
            Math.floor(Date.now() / 1000),
          ],
        );
        await client.query("COMMIT");
        result.written += res.rowCount ?? 0;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    }

    if (rows.length < batchSize) break;
    if (options.afterBatch && (await options.afterBatch(Date.now() - started)) === "abort") {
      result.stop = "aborted";
      log(`chain amounts: stopped after ${result.seen} rows to spare ingestion; re-run resumes`);
      break;
    }
  }
  return result;
}
