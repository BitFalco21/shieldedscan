import type { Pool } from "pg";

/**
 * A NEAR Intents crossing's ZEC amount, set from what the Zcash chain shows for its leg.
 *
 * The venue's own figure never quite equals what moved on Zcash, and the gap has changed over
 * time: rows stored before late August 2026 carry the quoted payout, today's inbound payouts are
 * 7,000 zat above the figure the venue reports, and an outbound deposit is sometimes reported net
 * of the venue's fee. So wherever our index can see the leg, the leg is the amount:
 *
 * - out of Zcash: what the leg's transaction paid the venue's deposit address;
 * - into Zcash, to a transparent address: what the leg's transaction paid that address;
 * - into Zcash, to a shielded address: the transparent value the payout moved into the shielded
 *   pools (inputs minus outputs minus fee). The venue pays from a transparent vault, so this is
 *   the payout when the transaction paid one recipient.
 *
 * A row is left on the venue's figure when the chain cannot state the leg, when another crossing
 * names the same transaction (a batch, where neither formula isolates one payout), or when the
 * chain's figure is further from the venue's than any revision seen (`MAX_RELATIVE_GAP`): that is
 * a wrong pointer, not a revision. The USD figure keeps the venue's price, applied to the amount.
 * A checked row is marked `zec_amount_basis = 'chain'`, which the poller's upsert then leaves alone.
 */

/** The largest gap between the chain and the venue taken as a revision; measured up to ~2%. */
export const MAX_RELATIVE_GAP = 0.05;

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
  if (Math.abs(chainZat - storedZat) > storedZat * MAX_RELATIVE_GAP) return "too-far";
  return "corrected";
}

/** The leg as the chain states it; NULL where it cannot. One row per candidate crossing. */
const CANDIDATES_SQL = (basisFilter: string) => `
  SELECT c.id, c.direction, c.timestamp::bigint AS ts, c.zec_amount_zat::bigint AS zat,
         c.zcash_address_kind AS kind,
         (SELECT count(*) FROM crosschain_transfer s
           WHERE s.zcash_txid = c.zcash_txid AND s.protocol = 'near-intents'
             AND s.status = 'completed') > 1 AS shared,
         (CASE
            WHEN c.direction = 'out' OR c.zcash_address_kind = 'transparent' THEN
              (SELECT sum(o.value_zat) FROM tx_transparent_io o
                WHERE o.txid = c.zcash_txid AND o.io = 'out'
                  AND o.address = CASE WHEN c.direction = 'out' THEN c.venue_deposit_address
                                       ELSE c.zcash_address END)
            WHEN c.direction = 'in' AND c.zcash_address_kind IN ('unified', 'sapling') THEN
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
   WHERE c.protocol = 'near-intents' AND c.status = 'completed' AND c.zcash_txid IS NOT NULL
     AND ${basisFilter}
     AND c.id > $1 AND ($2::bigint IS NULL OR c.timestamp >= $2)
   ORDER BY c.id
   LIMIT $3`;

interface CandidateRow {
  id: string;
  direction: string;
  ts: string;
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
  log?: (message: string) => void;
}

/** Relative-gap buckets for the report, by the path that measured the leg. */
const BUCKETS = ["0", "<0.01%", "<0.1%", "<1%", "<5%", ">=5%"] as const;

function bucket(stored: number, chain: number): (typeof BUCKETS)[number] {
  const gap = Math.abs(chain - stored) / stored;
  if (gap === 0) return "0";
  if (gap < 0.0001) return "<0.01%";
  if (gap < 0.001) return "<0.1%";
  if (gap < 0.01) return "<1%";
  if (gap < MAX_RELATIVE_GAP) return "<5%";
  return ">=5%";
}

export interface ChainAmountResult {
  seen: number;
  verdicts: Record<ChainAmountVerdict, number>;
  /** Rows the commit actually changed; a row the poller moved in between is skipped. */
  written: number;
  /** Chain minus stored, over corrected rows. Mixed signs: never a sanity total. */
  deltaZat: number;
  /** Gap distribution per direction and path (`in/transparent`, `in/shielded`, `out`). */
  gaps: Record<string, Record<string, number>>;
  /** A few refused-as-too-far rows, for reading. */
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
 * One pass over NEAR Intents crossings whose amount is still the venue's. A dry run writes
 * nothing; a commit writes batch by batch, each guarded on the stored amount still being the one
 * read, so a poller upsert in between wins and the row is checked again on the next pass.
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
    farSamples: [],
    stop: "complete",
  };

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
        const path =
          r.direction === "out"
            ? "out"
            : r.kind === "transparent"
              ? "in/transparent"
              : "in/shielded";
        const counts = (result.gaps[path] ??= Object.fromEntries(BUCKETS.map((b) => [b, 0])));
        counts[bucket(stored, chain)]! += 1;
      }
      if (verdict === "too-far" && result.farSamples.length < 10 && chain !== null) {
        result.farSamples.push({ id: r.id, stored, chain });
      }
      if (verdict === "corrected") result.deltaZat += chain! - stored;
      if (verdict === "corrected" || verdict === "same") {
        write.push({ id: r.id, chain: chain!, stored });
      }
    }

    if (options.commit && write.length > 0) {
      const res = await pool.query(
        `UPDATE crosschain_transfer c
            SET zec_amount_zat = u.chain,
                usd_value_at_swap = c.usd_value_at_swap * u.chain::double precision
                                    / NULLIF(c.zec_amount_zat, 0),
                zec_amount_basis = 'chain',
                updated_at = $4
           FROM unnest($1::text[], $2::bigint[], $3::bigint[]) AS u(id, chain, stored)
          WHERE c.id = u.id AND c.zec_amount_basis = 'venue' AND c.zec_amount_zat = u.stored`,
        [
          write.map((w) => w.id),
          write.map((w) => w.chain),
          write.map((w) => w.stored),
          Math.floor(Date.now() / 1000),
        ],
      );
      result.written += res.rowCount ?? 0;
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
