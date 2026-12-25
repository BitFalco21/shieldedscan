import { Hono } from "hono";
import { Pool } from "pg";
import {
  BAND_BOUNDARIES_ZEC,
  BLOSSOM_HEIGHT,
  NU7_HEIGHT,
  PAST_HALVING_HEIGHTS,
  REISSUANCE_START_HEIGHT,
  nextHalvingHeight,
  scheduledSubsidyZat,
  subsidyTail,
  type DistributionBand,
  type HalvingEvent,
  type HalvingSchedule,
  type LabelledBalances,
  type RichListEntry,
  type RichListSummary,
  type SubsidySplit,
  classifyZcashAddress,
} from "@/domain";
import { Cached } from "./cached";
import { addressValueExtremes } from "./address-extremes";
import { addressActivityWindow } from "./address-activity";
import { parseUtcDayStart } from "@/domain/list";
import { encodeCursor, INT8_SORT_KEY_MAX, seekFromCursors } from "@/data/cursor";
import type { CursorPage } from "@/data/source";
import { createPool } from "./pg-pool";
import { clampPageSize } from "./page-size";
import { unindexedPq } from "./pq-address";
import { atOneHeight, byBalance, mergeByBalance, pqAhead, type PqBalance } from "./pq-balances";
import "./pg-types";

/**
 * `GET /chain/network/halving`: the whole halving schedule, past and next, as a domain
 * `HalvingSchedule`. Not a reuse of `/v1/network/halving`, which serves only the next halving and
 * is not served on testnet.
 *
 * Every subsidy figure comes from the node's `getblocksubsidy`, never from arithmetic here; the
 * node answers for arbitrary past and future heights. The split between miner, funding streams and
 * lockbox changes by consensus rule (at the next halving the ZIP 214 funding stream and the NU6
 * lockbox both expire, so the miner's share falls 37.5% while the total falls 50%), which a locally
 * computed schedule could easily get wrong.
 *
 * The block interval is measured rather than assumed, because it feeds every date the page
 * prints: the observed mean runs slightly above the 75 s target, which over years adds up to days.
 */

/**
 * How many recent blocks the observed interval is averaged over: about 30 days at 75 s. Long enough
 * that a single slow block cannot move it, short enough to describe the chain as it runs now.
 */
const INTERVAL_SAMPLE_BLOCKS = 34_560;

/**
 * Below this many gaps inside the tip's era the mean is not reported (about a day at 25 s): right
 * after NU7 a handful of blocks would set every date on the page.
 */
const INTERVAL_MIN_GAPS = 3_456;

/** Future halvings listed beyond the next one, from `subsidyTail` in `domain/`. */
const UPCOMING_COUNT = 4;

/** An hour. The schedule is immutable; only the tip and the observed interval move. */
const CACHE_MS = 60 * 60_000;

interface NodeSubsidy {
  miner: number;
  founders: number;
  fundingstreamstotal: number;
  lockboxtotal: number;
  totalblocksubsidy: number;
}

export interface HalvingChainSource {
  getChainFacts(): Promise<{ height: number }>;
  getBlockSubsidy(height: number): Promise<NodeSubsidy>;
}

/**
 * The node reports ZEC floats; the domain speaks zatoshi. Rounded per field: the node's figures
 * are exact multiples of 1e-8, so this only undoes float representation. Mirrors
 * `toSubsidyBreakdown` in `v1/map.ts`.
 */
function toSplit(s: NodeSubsidy): SubsidySplit {
  const zat = (zec: number) => Math.round(zec * 100_000_000);
  return {
    totalZat: zat(s.totalblocksubsidy),
    minerZat: zat(s.miner),
    // Pre-Canopy the miner's counterpart was the Founders' Reward, which the node reports under its
    // own key. Folding it in gives one "everything that is not the miner" column across funding
    // regimes.
    fundingStreamsZat: zat(s.fundingstreamstotal) + zat(s.founders),
    lockboxZat: zat(s.lockboxtotal),
  };
}

/**
 * Mean seconds per block over the recent chain, or 0 when it cannot be measured.
 *
 * Exported because both halving surfaces need it (this route and `/v1/network/halving`), so the
 * site cannot publish two estimated dates for one event. Absurd gaps are excluded rather than
 * clamped, so a bad timestamp leaves the average alone. A negative gap counts: a block stamped ahead
 * makes the gap before it too long and the one after it negative, and only together are they right.
 *
 * 0 rather than a substituted target, so the caller decides: `estimateSecondsBetween` falls back
 * to the consensus target, and the page can say which it used.
 */
export async function observedBlockIntervalSeconds(pool: Pool): Promise<number> {
  // Only gaps between two blocks of the tip's era: across NU7 a 30-day window would average
  // 75-second and 25-second blocks into a pace neither era has.
  const { rows } = await pool.query<{ mean: number | null; gaps: string }>(
    `WITH tip AS (SELECT max(height) AS h FROM block)
     SELECT avg(gap) AS mean, count(*) AS gaps FROM (
       SELECT timestamp - lag(timestamp) OVER (ORDER BY height) AS gap
         FROM block, tip
        WHERE height > tip.h - $1
          AND height >= CASE WHEN tip.h >= $2 THEN $2 ELSE 0 END
     ) g WHERE gap BETWEEN -7200 AND 7200`,
    [INTERVAL_SAMPLE_BLOCKS, NU7_HEIGHT],
  );
  const mean = rows[0]?.mean;
  const gaps = Number(rows[0]?.gaps ?? 0);
  if (gaps < INTERVAL_MIN_GAPS) return 0;
  return typeof mean === "number" && Number.isFinite(mean) && mean > 0 ? mean : 0;
}

interface RichListRow {
  address: string;
  balance_zat: number;
  received_zat: number;
  first_height: number;
  last_height: number;
  /** NULL on any row the transaction-count backfill has not reached yet. Never coerced. */
  tx_count: number | null;
}

/**
 * Rows strictly ahead of a position in the list's order (balance descending, address ascending),
 * or at-or-ahead with `inclusive`. Two index-only range counts over `chain_address_balance_keyset_idx`;
 * the tiebreak compares under the column's collation, the one the index is sorted by. `$b` and `$a`
 * name the position's parameters.
 *
 * A rank is this count plus one. Counted in the statement that reads the rows, so a rank is always
 * the row's place among the balances the same response shows. Measured on 857,000 rows: under a
 * millisecond near the top, 25–40 ms at the very bottom.
 */
const countAhead = (b: string, a: string, inclusive: boolean): string =>
  `(SELECT count(*) FROM chain_address_balance WHERE balance_zat > ${b}::bigint)
   + (SELECT count(*) FROM chain_address_balance
       WHERE balance_zat = ${b}::bigint AND address ${inclusive ? "<=" : "<"} ${a})`;

type Holder = Omit<RichListEntry, "rank">;

const toHolder = (r: RichListRow): Holder => ({
  address: r.address,
  balanceZat: r.balance_zat,
  receivedZat: r.received_zat,
  firstHeight: r.first_height,
  lastHeight: r.last_height,
  // A NULL is refused here, while it is still a NULL: `Number(null)` is 0, which would pass every
  // downstream type check as a measurement. An address in this table has at least one transaction,
  // so 0 is not a possible true value.
  txCount: r.tx_count === null ? null : Number(r.tx_count),
  // No name here and none on the wire: a label is editorial, not chain data. It lives in
  // `ADDRESS_LABELS`, which the frontend holds and resolves from the address, so one fact never
  // depends on two deployments being in step.
});

/** What a rich-list page request carries. Cursors are opaque strings, decoded here. */
export interface RichListQuery {
  limit?: number;
  before?: string;
  after?: string;
  /**
   * Start the page at this absolute rank, 1-based: the only way to answer "who is the 500th
   * largest holder" without paging by cursor.
   *
   * Mutually exclusive with the cursors: two ways to name a position with a silent winner would
   * page somewhere the caller did not ask for.
   */
  fromRank?: number;
}

/**
 * One page of the rich list, keyset over `(balance_zat, address)`, each row with its rank.
 * Post-quantum holders are merged in at the block the page was read at (`pq-balances.ts`).
 *
 * Exported because both rich-list surfaces call it (the private `/chain/rich-list` and the public
 * `/v1/rich-list`), so the tie-aware predicate below has one implementation.
 *
 * A composite cursor because `balance_zat` is not unique (round balances repeat), so a
 * single-column seek would return an arbitrary slice past the first page. The address is the
 * tiebreak and both columns are in the cursor.
 *
 * Ranks are counted, not stored: a stored rank must be rewritten for nearly every row whenever one
 * address moves up, and between rewrites it disagrees with the live balances beside it. A rank is
 * a dense `row_number` in the list's own order, so ties are broken by address.
 */
export async function loadRichListPage(
  pool: Pool,
  query: RichListQuery = {},
): Promise<CursorPage<RichListEntry> & { height: number }> {
  const limit = clampPageSize(query.limit || undefined, 50);
  const seekAt = seekFromCursors(query, INT8_SORT_KEY_MAX);
  const seek = seekAt?.seek ?? null;
  const after = seekAt?.direction === "after";
  // Ascending when paging backwards, then reversed, as in every keyset here.
  const order = after ? "ASC" : "DESC";
  // A rank seek only makes sense forwards, and a cursor already names a position, so the two are
  // never combined (the caller rejects that pairing).
  const fromRank =
    seek || query.fromRank === undefined ? null : Math.max(1, Math.floor(query.fromRank));

  const { result, pq } = await atOneHeight(pool, async (holders) => {
    const params: unknown[] = [limit + 1];
    let boundary = "";
    let where = "";
    // How many legacy rows sit ahead of the position the page is read from, in its own snapshot.
    let ahead = "0";
    if (fromRank !== null) {
      // The holder at that rank, found by stepping the keyset index (index-only), then an ordinary
      // seek from it. A position, not a page: rule 10 is about cursors. Read through scalar
      // subqueries so the seek is an index condition; joined, the planner filtered every row.
      //
      // Stepped back by every post-quantum holder, since any of them may sit ahead of that rank;
      // the merge below then finds the exact one, so the page is widened by as many rows.
      const skip = Math.max(0, fromRank - 1 - holders.length);
      params[0] = limit + 1 + (fromRank - 1 - skip);
      boundary = `boundary AS MATERIALIZED (
                    SELECT balance_zat AS b, address AS a FROM chain_address_balance
                     ORDER BY balance_zat DESC, address ASC OFFSET $2::bigint LIMIT 1),`;
      where = `WHERE balance_zat <= (SELECT b FROM boundary)
                 AND (balance_zat < (SELECT b FROM boundary) OR address >= (SELECT a FROM boundary))`;
      ahead = "$2::bigint";
      params.push(skip);
    } else if (seek) {
      // Written out rather than as `(balance_zat, address) < ($2, $3)`. A row-value comparison
      // descends both columns, while this list descends the balance and ascends the address (the
      // tiebreak the keyset index stores). On a tie the row form would re-serve addresses above the
      // boundary and skip the ones below it, so some holders would appear on no page.
      //
      // The leading bound on `balance_zat` alone keeps this one indexed seek: the index starts from
      // that range and the tiebreak applies inside it.
      where = after
        ? "WHERE balance_zat >= $2::bigint AND (balance_zat > $2::bigint OR address < $3)"
        : "WHERE balance_zat <= $2::bigint AND (balance_zat < $2::bigint OR address > $3)";
      // Counted from the cursor, never from a row of the page: a backward page's head is unknown
      // until the probe row is sliced off. Forward, the page starts after the cursor's position,
      // which a row may still hold; backward, it ends just ahead of it.
      ahead = countAhead("$2", "$3", !after);
      params.push(seek.sortKey, seek.id);
    }

    // The height and the count arrive even when no legacy row does: a page may be all post-quantum.
    const { rows } = await pool.query<{ height: number; ahead: number; rows: RichListRow[] }>(
      `WITH ${boundary}
       page AS (
         SELECT address, balance_zat, received_zat, first_height, last_height, tx_count
           FROM chain_address_balance
           ${where}
          ORDER BY balance_zat ${order}, address ${order === "ASC" ? "DESC" : "ASC"}
          LIMIT $1)
       SELECT COALESCE((SELECT computed_height FROM chain_rich_list_meta), 0) AS height,
              ${ahead} AS ahead,
              COALESCE((SELECT json_agg(page ORDER BY balance_zat ${order},
                                                     address ${order === "ASC" ? "DESC" : "ASC"})
                          FROM page), '[]'::json) AS rows`,
      params,
    );
    return rows[0]!;
  });

  const legacy = result.rows.map(toHolder);
  if (after) legacy.reverse();

  // The post-quantum holders on the page's side of the position, and how many precede it.
  let holders: readonly PqBalance[] = pq;
  let ahead = Number(result.ahead);
  if (seek) {
    const at = { balanceZat: Number(seek.sortKey), address: String(seek.id) };
    holders = pq.filter((h) => (after ? byBalance(h, at) < 0 : byBalance(h, at) > 0));
    ahead += pq.filter((h) => (after ? byBalance(h, at) < 0 : byBalance(h, at) <= 0)).length;
  }
  let merged = mergeByBalance<Holder>(legacy, holders);
  if (after) {
    // `legacy` holds only the rows nearest the cursor, so the page is the merged list's tail.
    merged = merged.slice(-(limit + 1));
  } else if (fromRank !== null) {
    // `merged` starts `ahead` legacy rows into the list with every post-quantum holder in it.
    merged = merged.slice(Math.max(0, fromRank - 1 - ahead));
    ahead = fromRank - 1;
  }

  const hasMore = merged.length > limit;
  const page = after ? merged.slice(-limit) : merged.slice(0, limit);
  const first = page[0];
  const last = page[page.length - 1];
  // Forward, and from a rank, every row counted is ahead of the page. Backward, the count includes
  // the page itself, which ends at the last row counted.
  const headRank = after ? ahead - page.length + 1 : ahead + 1;

  /*
   * A rank window carries no cursor: its callers (the agent, `/v1` with `fromRank`) continue it by
   * asking for the next rank, and two ways to name a position would page somewhere unasked.
   */
  return {
    height: result.height,
    items: page.map((holder, i) => ({ rank: headRank + i, ...holder })),
    nextCursor:
      fromRank === null && last && (after || hasMore)
        ? encodeCursor(last.balanceZat, last.address)
        : null,
    prevCursor:
      fromRank === null && first && seek ? encodeCursor(first.balanceZat, first.address) : null,
  };
}

/**
 * The current balance and rank of each given address, in the order given, with the height both
 * are as of: one statement, so the height, the balances and the ranks share a snapshot.
 *
 * An address with no row holds nothing, and says so as zero with no rank. The index keeps a row
 * only while the balance is positive, so the absence is a measurement, as in `RichListStanding`.
 *
 * The ranks are one `row_number()` walk of the keyset index, stopped at the smallest balance asked
 * about: every row ahead of a labelled address has at least its balance. Labelled addresses are
 * large holders, so the walk is short; scattered over the whole list it measured 305 ms.
 */
export async function loadLabelledBalances(
  pool: Pool,
  addresses: readonly string[],
): Promise<LabelledBalances> {
  const { result, pq } = await atOneHeight(pool, () => labelledBalances(pool, addresses));
  const byAddress = new Map(result.items.map((item) => [item.address, item]));
  return {
    rankAsOfHeight: result.height,
    items: addresses.map((address) => {
      const item = byAddress.get(address);
      if (item === undefined) return { address, balanceZat: 0, rank: null };
      return { address, balanceZat: item.balanceZat, rank: item.rank + pqAhead(pq, item) };
    }),
  };
}

/** Each asked address holding a balance, with its rank among legacy addresses alone. */
async function labelledBalances(
  pool: Pool,
  addresses: readonly string[],
): Promise<{ height: number; items: { address: string; balanceZat: number; rank: number }[] }> {
  const { rows } = await pool.query<{
    computed_height: number;
    items: { address: string; balanceZat: number; rank: number }[];
  }>(
    // One row whatever was asked, so the height arrives even when no labelled address holds
    // anything.
    `WITH asked AS (
       SELECT address, balance_zat FROM chain_address_balance WHERE address = ANY($1::text[])
     ),
     ranked AS (
       SELECT address, row_number() OVER (ORDER BY balance_zat DESC, address ASC) AS rank
         FROM chain_address_balance
        WHERE balance_zat >= (SELECT min(balance_zat) FROM asked)
     )
     SELECT COALESCE((SELECT computed_height FROM chain_rich_list_meta), 0) AS computed_height,
            COALESCE((SELECT json_agg(json_build_object('address', asked.address,
                                                        'balanceZat', asked.balance_zat,
                                                        'rank', ranked.rank))
                        FROM asked JOIN ranked USING (address)), '[]'::json) AS items`,
    [addresses],
  );
  return { height: rows[0]?.computed_height ?? 0, items: rows[0]?.items ?? [] };
}

/** Where one address stands on the transparent rich list, at the height that list covers. */
export interface RichListStanding {
  /**
   * Whether the address has a rich-list row at all, i.e. holds a positive balance.
   *
   * Carried separately from a null rank because the two nulls mean opposite things: no row is a
   * measurement ("it holds nothing, so it is on no rich list"), while no answer is our own gap
   * (`nonexistent` versus `unmeasured`).
   */
  onList: boolean;
  /** Rank by balance. Null when `onList` is false. */
  rank: number | null;
  /** Transactions the address appears in. Null means not yet computed, never none. */
  txCount: number | null;
  /** The height the balances, and so the rank, cover; never the tip. 0 when never built. */
  computedHeight: number;
}

/**
 * One address's standing on the rich list: its rank and transaction count.
 *
 * A LEFT JOIN from the meta row, so a missing balance row still returns the height, and one
 * statement, so the height and the rank counted against those balances share a snapshot.
 *
 * A null rank with no row is a fact, not a gap: `chain_address_balance` holds only positive
 * balances (a spent-out address is deleted by `#applyBalanceDeltaAt`), so an absent row means the
 * address holds nothing. The caller reports that as `nonexistent`.
 *
 * No denominator: a rank is an ordinal and reads correctly alone, and counting every holder on
 * each lookup would add a full count to a public endpoint for nothing.
 */
export async function richListStanding(pool: Pool, address: string): Promise<RichListStanding> {
  const { result, pq } = await atOneHeight(pool, (holders) =>
    classifyZcashAddress(address) === "post-quantum"
      ? pqStanding(pool, address, holders)
      : legacyStanding(pool, address),
  );
  // No meta row: the rich list has never been built here. Everything is unknown, and
  // `onList: false` would claim the address holds nothing, which is not established.
  const { height, balanceZat, ahead, txCount } = result;
  if (balanceZat === null)
    return { onList: false, rank: null, txCount: null, computedHeight: height };
  const rank = ahead + pqAhead(pq, { address, balanceZat }) + 1;
  return { onList: true, rank, txCount, computedHeight: height };
}

/** An address's balance and the legacy rows ahead of it. `balanceZat` is null with no balance. */
interface Standing {
  height: number;
  balanceZat: number | null;
  ahead: number;
  txCount: number | null;
}

/** `address` is the canonical `tu` address, the one the list writes. */
async function pqStanding(
  pool: Pool,
  address: string,
  pq: readonly PqBalance[],
): Promise<Standing> {
  const holder = pq.find((h) => h.address === address);
  const { rows } = await pool.query<{ height: number; ahead: number }>(
    // Every legacy address sorts ahead of a `tu` one, so an equal balance is ahead too.
    `SELECT COALESCE((SELECT computed_height FROM chain_rich_list_meta), 0) AS height,
            (SELECT count(*) FROM chain_address_balance WHERE balance_zat >= $1::bigint) AS ahead`,
    [holder?.balanceZat ?? Number.MAX_SAFE_INTEGER],
  );
  return {
    height: rows[0]!.height,
    balanceZat: holder?.balanceZat ?? null,
    ahead: Number(rows[0]!.ahead),
    txCount: holder?.txCount ?? null,
  };
}

async function legacyStanding(pool: Pool, address: string): Promise<Standing> {
  const { rows } = await pool.query<{
    balance_zat: number | null;
    ahead: number | null;
    tx_count: string | null;
    computed_height: number;
  }>(
    // The counts take the address's balance through a scalar subquery, evaluated once, so they
    // are index conditions planned on their own; correlated to a joined row, the whole statement
    // was costed per meta row and compiled by JIT, which took longer than the count itself.
    `WITH target AS MATERIALIZED (
       SELECT address, balance_zat, tx_count FROM chain_address_balance WHERE address = $1
     )
     SELECT t.balance_zat, t.tx_count, m.computed_height,
            CASE WHEN t.address IS NULL THEN NULL
                 ELSE ${countAhead("(SELECT balance_zat FROM target)", "$1", false)} END AS ahead
       FROM chain_rich_list_meta m
       LEFT JOIN target t ON TRUE`,
    [address],
  );
  const row = rows[0];
  return {
    height: row?.computed_height ?? 0,
    balanceZat: row?.balance_zat ?? null,
    ahead: Number(row?.ahead ?? 0),
    txCount: row?.tx_count == null ? null : Number(row.tx_count),
  };
}

/**
 * The totals and the distribution: everything the page states above the list.
 *
 * Bands are computed here rather than materialised: one pass over the view is milliseconds, and a
 * second materialised thing could disagree with the first. Shared with
 * `/v1/rich-list/distribution`, like `loadRichListPage`.
 */
export async function loadRichListSummary(pool: Pool): Promise<RichListSummary> {
  const bounds = BAND_BOUNDARIES_ZEC.map((z) => z * 100_000_000);
  const { result, pq } = await atOneHeight(pool, async () => {
    // One statement, so the bands, the top of the list and the height share a snapshot.
    const { rows } = await pool.query<SummaryRow>(
      `SELECT COALESCE(m.computed_height, 0) AS height,
              COALESCE(m.unattributed_zat, 0) AS unattributed_zat,
              (SELECT COALESCE(json_agg(b), '[]'::json) FROM (
                 SELECT width_bucket(balance_zat, $1::bigint[]) - 1 AS band,
                        count(*)::int AS addresses, sum(balance_zat)::bigint AS total_zat
                   FROM chain_address_balance GROUP BY 1) b) AS bands,
              -- The list's own order: an index-only read of a thousand rows at most.
              ARRAY(SELECT balance_zat FROM chain_address_balance
                     ORDER BY balance_zat DESC, address ASC LIMIT $2)::text[] AS top
         FROM (SELECT) one LEFT JOIN chain_rich_list_meta m ON TRUE`,
      [bounds, TOP_SHARE_COUNTS.at(-1)],
    );
    return rows[0]!;
  });

  const byBand = new Map(result.bands.map((r) => [r.band, r]));
  const bands = bounds.map<DistributionBand>((fromZat, i) => {
    const to = bounds[i + 1] ?? Infinity;
    const inBand = pq.filter((h) => h.balanceZat >= fromZat && h.balanceZat < to);
    return {
      fromZat,
      addresses: (byBand.get(i)?.addresses ?? 0) + inBand.length,
      totalZat: (byBand.get(i)?.total_zat ?? 0) + sumZat(inBand.map((h) => h.balanceZat)),
    };
  });
  const top = [...result.top.map(Number), ...pq.map((h) => h.balanceZat)].sort((a, b) => b - a);
  return {
    height: result.height,
    addressCount: bands.reduce((n, b) => n + b.addresses, 0),
    totalZat: sumZat(bands.map((b) => b.totalZat)),
    // The stored total counts post-quantum outputs, which name a lock; the list names them.
    unattributedZat: Number(result.unattributed_zat) - sumZat(pq.map((h) => h.balanceZat)),
    bands,
    topShares: TOP_SHARE_COUNTS.map((count) => ({ count, totalZat: sumZat(top.slice(0, count)) })),
    asOf: Math.floor(Date.now() / 1000),
  };
}

/** The holders whose combined share is stated, largest last: how many balances the read takes. */
const TOP_SHARE_COUNTS = [10, 100, 1000] as const;

interface SummaryRow {
  height: number;
  unattributed_zat: number;
  bands: { band: number; addresses: number; total_zat: number }[];
  top: string[];
}

const sumZat = (values: readonly number[]): number => values.reduce((sum, v) => sum + v, 0);

/** Block timestamps for heights we already hold. Missing heights simply come back null. */
async function timestampsAt(
  pool: Pick<Pool, "query"> | undefined,
  heights: readonly number[],
): Promise<Map<number, number>> {
  if (pool === undefined || heights.length === 0) return new Map();
  const { rows } = await pool.query<{ height: number; timestamp: number }>(
    `SELECT height, timestamp FROM block WHERE height = ANY($1::int[])`,
    [heights],
  );
  return new Map(rows.map((r) => [r.height, r.timestamp]));
}

/**
 * Every subsidy change so far plus the next halving, oldest first: one implementation shared by
 * `/chain/network/halving` (the page) and `/v1/network/halving` (the public API and the agent).
 *
 * Blossom leads the list and NU7 joins it once activated. Neither is a halving and both are
 * labelled as such, but each is where the per-block subsidy changed; without them the history
 * would show subsidies with nothing to explain the steps. Without a Postgres pool the events still
 * come back, with `at` null: the subsidies come from the node.
 */
export async function loadHalvingEvents(
  chain: HalvingChainSource,
  pool: Pick<Pool, "query"> | undefined,
  height: number,
): Promise<HalvingEvent[]> {
  const next = nextHalvingHeight(height);
  const past = [BLOSSOM_HEIGHT, ...PAST_HALVING_HEIGHTS, NU7_HEIGHT]
    .filter((h) => h <= height)
    .sort((a, b) => a - b);
  const heights = [...past, next];
  const [stamps, splits] = await Promise.all([
    timestampsAt(pool, past),
    // Two node calls per halving (the block before and the block at), because what changed is the
    // subject.
    Promise.all(heights.flatMap((h) => [chain.getBlockSubsidy(h - 1), chain.getBlockSubsidy(h)])),
  ]);
  return heights.map((h, i) => ({
    kind: h === BLOSSOM_HEIGHT || h === NU7_HEIGHT ? "block-time-change" : "halving",
    height: h,
    at: stamps.get(h) ?? null,
    before: toSplit(splits[i * 2]!),
    after: toSplit(splits[i * 2 + 1]!),
  }));
}

const PQ_NOT_INDEXED =
  "this post-quantum address is for another network, or names a scheme this explorer does not index";

export function networkRoutes(chain: HalvingChainSource, connection?: string): Hono {
  const POOL = { max: 2, statement_timeout: 30_000 } as const;
  const pool = createPool(connection, POOL);
  const app = new Hono();
  let cached: { at: number; key: string; data: HalvingSchedule } | null = null;

  // What the cached schedule was built around: the halving it counts to, and whether NU7 had
  // activated (which adds an event to the history without moving the halving).
  const scheduleKey = (height: number) => `${nextHalvingHeight(height)}:${height >= NU7_HEIGHT}`;
  let inflight: Promise<HalvingSchedule> | null = null;

  async function build(): Promise<HalvingSchedule> {
    const { height } = await chain.getChainFacts();
    const next = nextHalvingHeight(height);
    const [interval, events] = await Promise.all([
      observedBlockIntervalSeconds(pool),
      loadHalvingEvents(chain, pool, height),
    ]);

    const tail = subsidyTail(next).steps.slice(0, UPCOMING_COUNT);
    // Confirmed against the node where it can answer. From the start of reissuance it refuses (the
    // bonus needs the parent block), and the scheduled part is the domain's formula, which tests
    // pin to the node at every boundary it can read.
    const upcoming = await Promise.all(
      tail.map(async (t) => ({
        height: t.height,
        totalZat:
          t.height < REISSUANCE_START_HEIGHT
            ? toSplit(await chain.getBlockSubsidy(t.height)).totalZat
            : scheduledSubsidyZat(t.height),
      })),
    );

    return {
      height,
      observedIntervalSeconds: interval,
      events,
      upcoming,
      asOf: Math.floor(Date.now() / 1000),
    };
  }

  app.get("/chain/network/halving", async (c) => {
    if (cached && Date.now() - cached.at < CACHE_MS) {
      // The tip moves faster than the cache and the countdown is measured from it, so the height is
      // refreshed on every request while the expensive part is reused.
      const { height } = await chain.getChainFacts();
      // ...unless the tip has crossed the halving or NU7 since it was built, in which case
      // reusing it would count down to a block already mined or omit an event that happened.
      if (scheduleKey(height) === cached.key) {
        return c.json({ ...cached.data, height, asOf: Math.floor(Date.now() / 1000) });
      }
      cached = null;
    }
    inflight ??= build()
      .then((data) => {
        cached = { at: Date.now(), key: scheduleKey(data.height), data };
        return data;
      })
      .finally(() => {
        inflight = null;
      });
    return c.json(await inflight);
  });

  /** The rich list. The keyset lives in `loadRichListPage`. */
  app.get("/chain/rich-list", async (c) => {
    const rawRank = c.req.query("fromRank");
    const before = c.req.query("before");
    const after = c.req.query("after");
    // A cursor and a rank both name a position; accepting both and picking one would page somewhere
    // the caller did not ask for (as `/v1` rejects `cursor` alongside `before`).
    if (rawRank !== undefined && (before !== undefined || after !== undefined)) {
      return c.json({ error: "fromRank names a position and so does a cursor — send one" }, 400);
    }
    // A malformed rank has no honest reading, so it is refused rather than coerced (as for
    // `parseMinUsdFilter`): an open set can keep a well-formed unknown, a number cannot.
    let fromRank: number | undefined;
    if (rawRank !== undefined) {
      const parsed = Number(rawRank);
      if (!Number.isFinite(parsed) || parsed < 1) {
        return c.json({ error: `fromRank must be a positive whole number: ${rawRank}` }, 400);
      }
      fromRank = Math.floor(parsed);
    }
    const { height: _, ...body } = await loadRichListPage(pool, {
      limit: Number(c.req.query("limit") ?? 50) || 50,
      before,
      after,
      ...(fromRank === undefined ? {} : { fromRank }),
    });
    return c.json(body);
  });

  /** The totals and the distribution, read at most once a minute: two passes over every balance. */
  const summaryMemo = new Cached<RichListSummary>(60_000);
  app.get("/chain/rich-list/summary", async (c) =>
    c.json(await summaryMemo.get(() => loadRichListSummary(pool))),
  );

  /**
   * One address's value extrema, the agent's per-address "biggest transaction" read. Bounded by
   * construction (see `address-extremes.ts`); token-gated like every /chain path.
   */
  app.get("/chain/addresses/:address/value-extremes", async (c) => {
    if (unindexedPq(c.req.param("address"))) return c.json({ error: PQ_NOT_INDEXED }, 422);
    return c.json(await addressValueExtremes(pool, c.req.param("address")));
  });

  /**
   * One address's activity over a period: the windowed counterpart of the lifetime totals.
   *
   * Both ends are required, as a cost bound: the height range is resolved with
   * `MIN(height)`/`MAX(height)` over `block`'s timestamp index (exact, since miner timestamps are
   * only loosely ordered), and an open-ended aggregate would scan the chain rather than the window.
   *
   * The response echoes the heights it resolved to, so a caller can check the translation; the
   * agent refuses a payload whose echo is missing, so an older API cannot answer about all of
   * history under a heading naming a month.
   */
  app.get("/chain/addresses/:address/activity", async (c) => {
    if (unindexedPq(c.req.param("address"))) return c.json({ error: PQ_NOT_INDEXED }, 422);
    const from = parseUtcDayStart(c.req.query("from"));
    const to = parseUtcDayStart(c.req.query("to"));
    if (from === null || to === null || to <= from) {
      return c.json(
        { error: "from and to are required UTC days (YYYY-MM-DD), and to must be after from" },
        400,
      );
    }
    return c.json({
      ...(await addressActivityWindow(pool, c.req.param("address"), from, to)),
      // The window as asked for, beside the heights it resolved to: the echo shows the request was
      // understood, the heights show what was counted.
      applied: { fromTimestamp: from, toTimestamp: to },
    });
  });

  return app;
}
