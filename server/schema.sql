-- Cross-chain transfers, and the ingest bookkeeping that lets a restart resume.
--
-- Zatoshis are BIGINT and timestamps BIGINT unix seconds, consistent with the `tx` table, so
-- crosschain_transfer.zcash_txid -> tx.txid is a plain SQL join.
--
-- Applied idempotently on service boot; safe to re-run.

CREATE TABLE IF NOT EXISTS crosschain_transfer (
  id                  TEXT PRIMARY KEY,          -- venue-prefixed, the upsert key
  protocol            TEXT   NOT NULL,
  direction           TEXT   NOT NULL CHECK (direction IN ('in', 'out')),
  status              TEXT   NOT NULL CHECK (status IN ('completed', 'pending', 'refunded')),
  timestamp           BIGINT NOT NULL,           -- unix seconds

  counterpart_chain   TEXT   NOT NULL,
  counterpart_asset   TEXT   NOT NULL,
  counterpart_amount  DOUBLE PRECISION,          -- decimal asset units; NULL = unsettled
  counterpart_tx_hash TEXT,
  counterpart_address TEXT,
  -- A wrapped claim (Maya synth `ZEC/ZEC`) rather than the asset itself.
  counterpart_is_synthetic BOOLEAN NOT NULL DEFAULT false,

  zcash_txid          TEXT,
  zcash_address       TEXT,
    -- Derived at ingest by classifyZcashAddress, not by a SQL regex: the TypeScript classifier is
    -- the single source of truth (it also drives the UI). Stored so "what share of inbound ZEC
    -- lands somewhere shielded-capable" is a GROUP BY.
  zcash_address_kind  TEXT CHECK (zcash_address_kind IN ('transparent', 'sapling', 'unified', 'post-quantum')),

  zec_amount_zat      BIGINT NOT NULL,
  usd_value_at_swap   DOUBLE PRECISION,          -- venue's own price at swap time

  first_seen_at       BIGINT NOT NULL,           -- when WE first stored it, not chain time
  updated_at          BIGINT NOT NULL
);

-- Migrations for tables that already exist. `CREATE TABLE IF NOT EXISTS` is a no-op once the
-- table exists, so every later column needs its own idempotent ALTER, or a fresh database and an
-- upgraded one would end up with different schemas.
ALTER TABLE crosschain_transfer
  ADD COLUMN IF NOT EXISTS counterpart_is_synthetic BOOLEAN NOT NULL DEFAULT false;

-- The counterpart leg's venue-published USD value. NULL on rows ingested before the column
-- existed: honest gaps, not zeros.
ALTER TABLE crosschain_transfer
  ADD COLUMN IF NOT EXISTS counterpart_usd_at_swap DOUBLE PRECISION;

-- The venue's own deposit address: the key NEAR Intents' explorer indexes by (see
-- `lib/venue-links.ts`). NULL on rows ingested before the column existed; the head poller's
-- re-upserts fill recent rows, and older ones need a venue re-backfill.
ALTER TABLE crosschain_transfer
  ADD COLUMN IF NOT EXISTS venue_deposit_address TEXT;

-- The venue's own id for the counterpart asset (`nep141:eth-0xa0b8….omft.near`, `ETH.USDC-0X…`),
-- the string `counterpart_asset` was resolved from. NULL on rows ingested before the column
-- existed; `repair-crosschain-assets` fills the NEAR Intents ones from the venue's history.
ALTER TABLE crosschain_transfer
  ADD COLUMN IF NOT EXISTS counterpart_asset_id TEXT;

-- Where zec_amount_zat came from: the venue's report, or the Zcash leg as our index shows it
-- (`crosschain-chain-amounts.ts`). A checked amount is never overwritten by a venue re-read.
-- The CHECK makes adding it one validating scan under an exclusive lock: about a second here.
ALTER TABLE crosschain_transfer
  ADD COLUMN IF NOT EXISTS zec_amount_basis TEXT NOT NULL DEFAULT 'venue'
    CHECK (zec_amount_basis IN ('venue', 'chain'));

-- NU8's post-quantum `tu1` addresses are a fourth kind. Widened only while the stored constraint
-- lacks it, so a boot does not re-validate the table under its lock every time.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'crosschain_transfer_zcash_address_kind_check'
       AND pg_get_constraintdef(oid) NOT LIKE '%post-quantum%'
  ) THEN
    ALTER TABLE crosschain_transfer DROP CONSTRAINT crosschain_transfer_zcash_address_kind_check;
    ALTER TABLE crosschain_transfer ADD CONSTRAINT crosschain_transfer_zcash_address_kind_check
      CHECK (zcash_address_kind IN ('transparent', 'sapling', 'unified', 'post-quantum'));
  END IF;
END $$;

-- The keyset index. Both columns DESC so `WHERE (timestamp, id) < ($ts, $id)
-- ORDER BY timestamp DESC, id DESC` is one index scan with no sort.
CREATE INDEX IF NOT EXISTS crosschain_transfer_keyset_idx
  ON crosschain_transfer (timestamp DESC, id DESC);

-- The default read path hides venue settlement legs (ZEC<->CACAO, ZEC<->RUNE), so that predicate
-- gets its own index. Filtered by asset, not chain: wrapped ZEC lives on MAYA too, and a chain
-- filter would drop every ZEC-to-wrapped-ZEC transfer. `IF NOT EXISTS` keeps an existing index's
-- predicate, so changing this one needs a one-off DROP, not a permanent one here.
CREATE INDEX IF NOT EXISTS crosschain_transfer_public_keyset_idx
  ON crosschain_transfer (timestamp DESC, id DESC)
  WHERE counterpart_asset NOT IN ('CACAO', 'RUNE');

-- One counterpart chain, newest first: a chain with few transfers, or none, is a seek rather than a
-- walk of the whole table. On a live database, build it by hand first with
-- `CREATE INDEX CONCURRENTLY`, so this line is then a no-op.
CREATE INDEX IF NOT EXISTS crosschain_transfer_chain_keyset_idx
  ON crosschain_transfer (counterpart_chain, timestamp DESC, id DESC);

-- The `/tx` page asks "is this transaction a swap's Zcash leg?" on every view, so the lookup is one
-- seek. Partial: a pending leg's txid is NULL and is never looked up.
CREATE INDEX IF NOT EXISTS crosschain_transfer_zcash_txid_idx
  ON crosschain_transfer (zcash_txid)
  WHERE zcash_txid IS NOT NULL;

-- Supports the shielded-capable-destination statistic and per-chain rollups.
CREATE INDEX IF NOT EXISTS crosschain_transfer_kind_idx
  ON crosschain_transfer (direction, zcash_address_kind);

-- Per-venue liveness and resumable backfill offsets. One row per key, JSON payload so a
-- new ingest job does not need a migration.
CREATE TABLE IF NOT EXISTS ingest_state (
  key        TEXT PRIMARY KEY,
  state      JSONB  NOT NULL,
  updated_at BIGINT NOT NULL
);

-- The next free request instant per venue key, shared by every process holding the key (the live
-- poller and a one-off repair). A venue limiting per key counts both, so two in-process limiters
-- would each keep their spacing and still collide; each caller reserves a slot here instead.
CREATE TABLE IF NOT EXISTS venue_request_slot (
  venue      TEXT PRIMARY KEY,
  next_at_ms BIGINT NOT NULL
);

-- Daily ZEC/USD closes, one row per day since launch.
--
-- `source` matters: there is no canonical daily ZEC price. Free aggregators (Yahoo Finance's
-- daily close and CoinCodex) typically differ by a couple of percent on the same day, and by far
-- more in thin early periods, because they aggregate different exchanges by different methods.
-- Storing a price without naming its source would publish one aggregator's figure as the price.
--
-- The primary source is `yahoo` (true daily closes) from 2017-11-09; `coincodex` fills
-- 2016-10-29..2017-11-08, the launch year no free source covers with real closes.
CREATE TABLE IF NOT EXISTS zec_price_daily (
  day        DATE PRIMARY KEY,
  usd        DOUBLE PRECISION NOT NULL CHECK (usd >= 0),
  source     TEXT NOT NULL,
  fetched_at BIGINT NOT NULL
);

-- Daily USD→currency rates, so a ZEC amount can be valued in another currency without a second
-- price history per currency:
--
--     ZEC in X on day D  =  zec_price_daily.usd(D)  ×  fx_rate_daily.rate(D, X)
--
-- `rate` is always units of the currency per one USD, fiat and BTC alike. `rate_day` is the day
-- the rate was published: the ECB quotes business days only, and a carried day shows the previous
-- publication here instead of silently duplicating it.
CREATE TABLE IF NOT EXISTS fx_rate_daily (
  day        DATE NOT NULL,
  currency   TEXT NOT NULL,
  rate       DOUBLE PRECISION NOT NULL CHECK (rate > 0),
  rate_day   DATE NOT NULL,
  source     TEXT NOT NULL,
  fetched_at BIGINT NOT NULL,
  PRIMARY KEY (day, currency)
);

-- The /ai-agent endpoint's daily token meter. One row per UTC day.
--
-- A keyless LLM endpoint is the one surface here where a request costs real money, so it needs a
-- bound a per-IP rate limit cannot provide against a distributed caller.
--
-- A per-day counter, not a per-client quota: a quota means storing usage against an identity,
-- which keeping no visitor logs rules out. It lives in Postgres rather than memory so a
-- container restart does not reset the budget.
CREATE TABLE IF NOT EXISTS agent_budget (
  day        DATE   PRIMARY KEY,
  tokens_in  BIGINT NOT NULL DEFAULT 0,
  tokens_out BIGINT NOT NULL DEFAULT 0,
  requests   BIGINT NOT NULL DEFAULT 0,
  updated_at BIGINT NOT NULL
);

-- The admission bucket beside the meter: capacity = the daily budget, refilling at budget/86400
-- tokens per second, so a drain costs everyone else at most an hour rather than the rest of the
-- UTC day. One row, no caller identity. Mirrored in `agent/budget.ts`.
CREATE TABLE IF NOT EXISTS agent_budget_bucket (
  id         SMALLINT PRIMARY KEY CHECK (id = 1),
  level      BIGINT   NOT NULL,
  updated_at BIGINT   NOT NULL
);

-- Market capitalisations for `/compare`, refreshed every few minutes by `MarketCapTracker`.
--
-- The whole table is replaced on every successful poll: rows absent from the latest response are
-- deleted, so an asset that drops out of the upstream's top 250 cannot linger at its last market
-- cap as if current.
--
-- `market_cap_usd` is the upstream's own figure, never recomputed as
-- `price_usd * circulating_supply` (the two come from different snapshots).
--
-- `is_stablecoin` comes from the upstream's own category, so a new stablecoin is excluded from the
-- picker with no code change.
CREATE TABLE IF NOT EXISTS coin_market (
  id                 TEXT PRIMARY KEY,
  symbol             TEXT NOT NULL,
  name               TEXT NOT NULL,
  market_cap_usd     DOUBLE PRECISION NOT NULL CHECK (market_cap_usd > 0),
  price_usd          DOUBLE PRECISION NOT NULL,
  circulating_supply DOUBLE PRECISION NOT NULL,
  market_cap_rank    INTEGER,
  is_stablecoin      BOOLEAN NOT NULL,
  fetched_at         BIGINT NOT NULL
);

-- What the X account has published, and what it deliberately did not.
--
-- `claimed` is written before the X call and is never retried: after a crash mid-post we cannot
-- tell whether X accepted it, and a duplicate post is worse than a missed one.
--
-- `figures` is the snapshot exactly as published. The card route re-renders from this row, so the
-- image, the text and the audit record are one set of numbers.
CREATE TABLE IF NOT EXISTS social_post (
  kind       TEXT   NOT NULL,          -- daily | swap | shielding | unshielding
  event_key  TEXT   NOT NULL,          -- Paris day for daily; txid or transfer id for events
  status     TEXT   NOT NULL           -- claimed | posted | skipped | superseded | failed
             CHECK (status IN ('claimed','posted','skipped','superseded','failed')),
  reason     TEXT,
  figures    JSONB,
  tweet_id   TEXT,
  created_at BIGINT NOT NULL,
  posted_at  BIGINT,
  PRIMARY KEY (kind, event_key)
);

-- How far the poster has considered each kind of event. Separate from `social_post` because that
-- table records what was decided and this one what was looked at. A kind with no row has
-- considered nothing.
--
-- The value is opaque to this table (a timestamp for a venue feed, a height for a chain walk), so
-- a new kind needs no migration.
CREATE TABLE IF NOT EXISTS social_watermark (
  kind       TEXT PRIMARY KEY,
  value      TEXT   NOT NULL,
  updated_at BIGINT NOT NULL
);

-- How each shielded pool was used, per UTC day, and how many notes it held at the day's last block.
-- Written by the API's `PoolUsageTracker` (`server/pool-usage.ts`), not a follower matview, so no
-- follower redeploy is needed. The last three days are recomputed on every pass, absorbing late
-- blocks and reorgs. One row per (day, pool).
--
-- `txs` counts transactions that used the pool (carried a bundle in it), as `chain_day_pool_tx`
-- does, so the two can be held against each other; the kind columns partition it (fully shielded,
-- mixed or coinbase). The bundle columns are per pool (Sapling spends and outputs, Orchard and
-- Ironwood actions, Sprout JoinSplits); the others are NULL, never 0. `notes_at_close` is the
-- note commitment tree size at `close_height`: NULL for Sprout (the node reports none) and before
-- a pool activated.
CREATE TABLE IF NOT EXISTS pool_usage_daily (
  day            DATE    NOT NULL,
  pool           TEXT    NOT NULL CHECK (pool IN ('sprout', 'sapling', 'orchard', 'ironwood')),
  txs            INTEGER NOT NULL,
  fully_shielded INTEGER NOT NULL,
  mixed          INTEGER NOT NULL,
  shielding      INTEGER NOT NULL,
  unshielding    INTEGER NOT NULL,
  indeterminate  INTEGER NOT NULL,
  coinbase       INTEGER NOT NULL,
  spends         BIGINT,
  outputs        BIGINT,
  actions        BIGINT,
  joinsplits     BIGINT,
  notes_at_close BIGINT,
  close_height   INTEGER,
  computed_at    BIGINT  NOT NULL,
  PRIMARY KEY (day, pool)
);

-- What crossed the shielded boundary, per UTC day, kept by the same paced tracker as
-- `pool_usage_daily`. Two jobs:
--  - the per-transaction direction counts that `loadChainWindow` reads for every covered day,
--    reading `tx` only for the newest two days or wherever coverage stops;
--  - the day's largest shielding, unshielding and pool migration, the source of the all-time
--    records. A txid is stored only when that day's maximum is unique (`*_ties` = 1).
-- Amounts follow `chain_day_pool_migration`'s signs: value-balance columns in domain sign,
-- Sprout's `vpub_net` negated. A migration is that view's predicate, held to it by a parity test:
-- one pool gaining, at least one losing, no transparent side (`kind = 'shielded'`).
CREATE TABLE IF NOT EXISTS boundary_daily (
  day                  DATE    PRIMARY KEY,
  shielding_txs        BIGINT  NOT NULL,
  unshielding_txs      BIGINT  NOT NULL,
  indeterminate_txs    BIGINT  NOT NULL,
  migration_txs        BIGINT  NOT NULL,
  max_shielding_zat    BIGINT,
  max_shielding_ties   INTEGER NOT NULL,
  max_shielding_txid   TEXT,
  max_unshielding_zat  BIGINT,
  max_unshielding_ties INTEGER NOT NULL,
  max_unshielding_txid TEXT,
  max_migration_zat    BIGINT,
  max_migration_ties   INTEGER NOT NULL,
  max_migration_txid   TEXT,
  computed_at          BIGINT  NOT NULL
);

-- Who mined each UTC day, by payout address, kept by the same paced tracker as the two tables
-- above, for `/v1/analytics/miners`: any window, all of history included, is a sum over these rows
-- instead of a scan of `block`. Built from the miner columns written from `parseBlock`, so nothing
-- here re-derives a miner.
--
-- `mining_day` is one row per computed day; a day whose blocks still had no recorded miner keeps
-- its count in `unrecorded_blocks` and is recomputed (hourly at most) until that reaches zero.
CREATE TABLE IF NOT EXISTS mining_day (
  day               DATE    PRIMARY KEY,
  blocks            INTEGER NOT NULL,
  unrecorded_blocks INTEGER NOT NULL,
  computed_at       BIGINT  NOT NULL
);
-- The day's first and last block, over all its blocks: a window of whole days has exactly the
-- bounds of its days, so `windowHeightRange` reads these instead of scanning every block in the
-- window. NULL only on a row computed before they existed, which is recomputed.
ALTER TABLE mining_day ADD COLUMN IF NOT EXISTS first_height INTEGER;
ALTER TABLE mining_day ADD COLUMN IF NOT EXISTS last_height INTEGER;
-- The rule the day was computed under (`MINING_DAY_REVISION`); an older or NULL one (a row from
-- before it existed, or from an image that does not know the rule) is recomputed, newest first.
ALTER TABLE mining_day ADD COLUMN IF NOT EXISTS revision SMALLINT;
-- The computed_at the revision was written with: an older image's upsert moves computed_at alone,
-- so a day it rewrites reads as stale and is recomputed.
ALTER TABLE mining_day ADD COLUMN IF NOT EXISTS revision_at BIGINT;
-- One row per (day, kind, payout address). `address` is '' for a shielded coinbase (ZIP 213) and
-- for one whose largest output names no address (a bare public key, used by some early miners):
-- neither has an address to group by. Two addresses are never merged.
-- `reward_zat` is the miner's take, NULL unless every block in the row has one: a shielded
-- coinbase's is its pool value balances (ZIP 213 hides the payee, not the amount), a bare-key
-- payout's is not settled. Fees are summed over the blocks whose fee total is known, and
-- `fee_blocks` says how many those were.
CREATE TABLE IF NOT EXISTS mining_day_payout (
  day          DATE    NOT NULL,
  kind         TEXT    NOT NULL CHECK (kind IN ('transparent', 'shielded', 'unknown')),
  address      TEXT    NOT NULL,
  blocks       INTEGER NOT NULL,
  reward_zat   BIGINT,
  fee_zat      BIGINT  NOT NULL,
  fee_blocks   INTEGER NOT NULL,
  first_height INTEGER NOT NULL,
  last_height  INTEGER NOT NULL,
  PRIMARY KEY (day, kind, address)
);
-- The day's shielded coinbases a reviewed pool's own marker names (`SHIELDED_POOL_MARKERS`), per
-- pool: a subset of the day's `shielded` payout row, written in the same statement. Same columns
-- and rules as that row. A shielded block no marker names is in that row only.
CREATE TABLE IF NOT EXISTS mining_day_shielded_pool (
  day          DATE    NOT NULL,
  mining_pool  TEXT    NOT NULL,
  blocks       INTEGER NOT NULL,
  reward_zat   BIGINT,
  fee_zat      BIGINT  NOT NULL,
  fee_blocks   INTEGER NOT NULL,
  first_height INTEGER NOT NULL,
  last_height  INTEGER NOT NULL,
  PRIMARY KEY (day, mining_pool)
);
-- The marker registry a day was computed under (`MARKER_SET`); a day under another is recomputed.
ALTER TABLE mining_day ADD COLUMN IF NOT EXISTS marker_set TEXT;

-- Transparent volume and active addresses, kept by `TransparentTracker` in
-- `server/transparent-daily.ts` and read by `/v1/analytics/transparent`. API-owned, like the
-- tables above: a rollup of `tx` and `tx_transparent_io`, so the follower is untouched.
--
-- One row per UTC day. Volume is the day's non-coinbase transparent outputs and the inputs they
-- spent, split by the transaction's kind (`transparent` has no shielded side, `mixed` crosses the
-- boundary); the three address counts are exact distinct counts for that day.
CREATE TABLE IF NOT EXISTS transparent_daily (
  day                 DATE    PRIMARY KEY,
  outputs             INTEGER NOT NULL,
  unaddressed_outputs INTEGER NOT NULL,
  out_transparent_zat BIGINT  NOT NULL,
  out_mixed_zat       BIGINT  NOT NULL,
  inputs              INTEGER NOT NULL,
  unresolved_inputs   INTEGER NOT NULL,
  in_transparent_zat  BIGINT  NOT NULL,
  in_mixed_zat        BIGINT  NOT NULL,
  active_addresses    INTEGER NOT NULL,
  sending_addresses   INTEGER NOT NULL,
  receiving_addresses INTEGER NOT NULL,
  computed_at         BIGINT  NOT NULL
);

-- Each day's distinct addresses, which a month and a trailing window are counted from: a distinct
-- count never adds across days. A final month's rows are deleted once its days are older than the
-- retention window (`ADDRESS_RETENTION_DAYS`), so this holds about three months, not the chain.
CREATE TABLE IF NOT EXISTS transparent_day_address (
  day      DATE    NOT NULL,
  address  TEXT    NOT NULL,
  sent     BOOLEAN NOT NULL,
  received BOOLEAN NOT NULL,
  PRIMARY KEY (day, address)
);

-- One row per calendar month: exact distinct counts over the month's days. `complete` once the
-- month has ended outside the newest three days; until then the count is the month so far, over
-- `days` days.
CREATE TABLE IF NOT EXISTS transparent_monthly (
  month               DATE    PRIMARY KEY,
  active_addresses    INTEGER NOT NULL,
  sending_addresses   INTEGER NOT NULL,
  receiving_addresses INTEGER NOT NULL,
  days                INTEGER NOT NULL,
  complete            BOOLEAN NOT NULL,
  computed_at         BIGINT  NOT NULL
);

-- The trailing 7, 30 and 90 complete UTC days, ending `last_day`: exact distinct counts.
CREATE TABLE IF NOT EXISTS transparent_trailing (
  days                INTEGER PRIMARY KEY,
  last_day            DATE    NOT NULL,
  active_addresses    INTEGER NOT NULL,
  sending_addresses   INTEGER NOT NULL,
  receiving_addresses INTEGER NOT NULL,
  computed_at         BIGINT  NOT NULL
);

-- How many transactions every transparent address appears in, kept by `AddressCountTracker` in
-- `server/address-counts.ts` for all addresses, emptied ones included. Additive: a transaction is
-- in one block, so counts over disjoint height ranges sum. Stored only through `applied_height`,
-- at least the reorg depth below the tip, moved in the same transaction as the counts it covers;
-- blocks above it are counted live when read. Each pass rewrites only the count of each address it
-- touches, so pages keep room for an updated row beside the old one (a HOT update writes no index
-- entry).
CREATE TABLE IF NOT EXISTS address_tx_count (
  address  TEXT    PRIMARY KEY,
  tx_count INTEGER NOT NULL
) WITH (fillfactor = 90);

CREATE TABLE IF NOT EXISTS address_tx_count_state (
  id             BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  applied_height INTEGER NOT NULL,
  updated_at     BIGINT  NOT NULL
);

-- The address-count backfill's append-only log: one (address, n) row per address per range, no
-- index, folded into address_tx_count once by `foldAddressLog`. Appending costs only the range's
-- own reads, where an upsert into the large table costs random page reads per address. UNLOGGED,
-- with an UNLOGGED watermark, so a crash empties both together and the backfill resumes from
-- address_tx_count_state: counts can be lost to a crash, never doubled.
CREATE UNLOGGED TABLE IF NOT EXISTS address_tx_count_log (
  address TEXT    NOT NULL,
  n       INTEGER NOT NULL
);

CREATE UNLOGGED TABLE IF NOT EXISTS address_tx_count_log_state (
  id             BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  applied_height INTEGER NOT NULL
);

-- Block age on arrival: how old a block was by its own header timestamp when our follower first
-- stored it (`block.received_at − block.timestamp`), per UTC day and reviewed mining pool. Kept by
-- the API's `BlockArrivalTracker` (`server/block-arrival.ts`); recording begins with the follower's
-- first stamp, and nothing earlier exists. `grp` is `all`, a mining pool id, or `unattributed`.
-- `measured` excludes blocks stored past 600 s (`late`: almost always our outage); the rest of
-- `blocks` carries no stamp. Percentiles are nearest-rank whole seconds, NULL below 10 measured.
CREATE TABLE IF NOT EXISTS block_arrival_day (
  day         DATE    NOT NULL,
  grp         TEXT    NOT NULL,
  blocks      INTEGER NOT NULL,
  measured    INTEGER NOT NULL,
  late        INTEGER NOT NULL,
  p50_seconds INTEGER,
  p90_seconds INTEGER,
  computed_at BIGINT  NOT NULL,
  PRIMARY KEY (day, grp)
);
-- The labels (payout addresses and shielded-coinbase markers) a day was grouped under
-- (`ARRIVAL_LABEL_SET`); a day grouped under others is recomputed, newest first.
ALTER TABLE block_arrival_day ADD COLUMN IF NOT EXISTS label_revision TEXT;
-- The same over the last 7, 30 and 90 UTC days, today included, computed over the window's blocks:
-- percentiles do not combine, so a window's median is never derived from its days'.
CREATE TABLE IF NOT EXISTS block_arrival_window (
  window_key  TEXT    NOT NULL CHECK (window_key IN ('7d', '30d', '90d')),
  from_day    DATE    NOT NULL,
  to_day      DATE    NOT NULL,
  grp         TEXT    NOT NULL,
  blocks      INTEGER NOT NULL,
  measured    INTEGER NOT NULL,
  late        INTEGER NOT NULL,
  p50_seconds INTEGER,
  p90_seconds INTEGER,
  computed_at BIGINT  NOT NULL,
  PRIMARY KEY (window_key, grp)
);

-- What each UTC day held that no other table states, kept by `DayFactsTracker` in
-- `server/day-facts.ts`: blocks and the time between them, transaction versions, transparent outputs by script type,
-- and the day's largest transactions with how many reached each amount. A day's rows in all five
-- tables are replaced together in one transaction, so `block_facts_daily`, which has one row for
-- every computed day, is also the record of which days are counted, and how far.
--
-- An interval is a block's header time less its parent's, filed under the block's own day. Miners
-- set the times and they are not monotonic, so one can be negative.
CREATE TABLE IF NOT EXISTS block_facts_daily (
  day             DATE    PRIMARY KEY,
  blocks          INTEGER NOT NULL,
  first_height    INTEGER NOT NULL,
  last_height     INTEGER NOT NULL,
  -- Every block also carries one coinbase, which these leave out.
  transparent_txs INTEGER NOT NULL,
  mixed_txs       INTEGER NOT NULL,
  shielded_txs    INTEGER NOT NULL,
  -- Over the blocks whose fees are known, and how many those are.
  fees_zat        BIGINT  NOT NULL,
  fee_blocks      INTEGER NOT NULL,
  intervals       INTEGER NOT NULL,
  sum_seconds     BIGINT  NOT NULL,
  -- The longest, the lowest height it ends at, and how many blocks tie for it.
  max_seconds     INTEGER,
  max_height      INTEGER,
  max_ties        INTEGER NOT NULL,
  -- Blocks whose interval was strictly longer than 10, 30 and 60 minutes.
  over_600        INTEGER NOT NULL,
  over_1800       INTEGER NOT NULL,
  over_3600       INTEGER NOT NULL,
  -- The newest block's time when the day was counted. Until it is well past the day's end the day
  -- may be short, so such a day is counted again and read as partial.
  counted_through BIGINT  NOT NULL
);

CREATE TABLE IF NOT EXISTS tx_version_daily (
  day     DATE     NOT NULL,
  version SMALLINT NOT NULL,
  kind    TEXT     NOT NULL,
  txs     INTEGER  NOT NULL,
  PRIMARY KEY (day, version, kind)
);

-- `txs` is the transactions with at least one such output, so it does not add up across types.
CREATE TABLE IF NOT EXISTS output_type_daily (
  day         DATE    NOT NULL,
  script_type TEXT    NOT NULL,
  kind        TEXT    NOT NULL,
  outputs     INTEGER NOT NULL,
  txs         INTEGER NOT NULL,
  PRIMARY KEY (day, script_type, kind)
);

-- The day's largest by `measure` (`transparent`, `shielding`, `unshielding`, `migration`), ranked
-- by value then txid. One row more than any answer lists, so a tie at the cut-off is seen.
CREATE TABLE IF NOT EXISTS largest_tx_daily (
  day          DATE     NOT NULL,
  measure      TEXT     NOT NULL,
  rank         SMALLINT NOT NULL,
  txid         TEXT     NOT NULL,
  block_height INTEGER  NOT NULL,
  kind         TEXT     NOT NULL,
  value_zat    BIGINT   NOT NULL,
  PRIMARY KEY (measure, day, rank)
);

-- How many transactions fell in each band of value, by the band's lower edge. An edge of -1 holds
-- those whose public value the index could not state.
CREATE TABLE IF NOT EXISTS value_band_daily (
  day       DATE    NOT NULL,
  measure   TEXT    NOT NULL,
  floor_zat BIGINT  NOT NULL,
  txs       INTEGER NOT NULL,
  PRIMARY KEY (measure, day, floor_zat)
);

-- Each tracked address's balance at every UTC day's highest block, kept by `ReserveTracker` in
-- `server/exchange-reserves.ts` for the addresses `EXCHANGE_MEMBERS` counts under an exchange
-- (`src/domain/exchange-reserves.ts`). No names here: the grouping is read from that list.
--
-- A row a day from the address's first use, emptied days included. Only days whose highest block
-- is at least the reorg depth below the tip are stored, so a row never needs taking back; the days
-- above are computed live when read. The state row is each address's watermark, moved in the same
-- transaction as the rows it covers and only from where it stood.
CREATE TABLE IF NOT EXISTS address_balance_daily (
  address      TEXT    NOT NULL,
  day          DATE    NOT NULL,
  balance_zat  BIGINT  NOT NULL,
  close_height INTEGER NOT NULL,
  PRIMARY KEY (address, day)
);

CREATE TABLE IF NOT EXISTS address_balance_daily_state (
  address        TEXT    PRIMARY KEY,
    -- The highest block covered: the close of `through_day`, or -1 before the first day.
  through_height INTEGER NOT NULL,
  through_day    DATE,
  balance_zat    BIGINT  NOT NULL,
    -- The first day with a row, or NULL while the address has not been used.
  first_day      DATE,
  updated_at     BIGINT  NOT NULL
);

-- Every transaction that touches a labelled address, kept by `LabelFlowTracker` in
-- `server/label-flows.ts` for the exchange flows: what each labelled address gained or lost in it,
-- and the transparent value on its unlabelled side. Which exchange an address belongs to is not
-- stored: it is applied when read, so regrouping needs no recompute.
--
-- A transaction is always stored WHOLE for the current label set (its rows deleted and rewritten
-- together), so reaching it from two addresses gives one answer. Only heights at least the reorg
-- depth below the tip are stored, so a row never needs taking back.
CREATE TABLE IF NOT EXISTS label_flow_io (
  txid         TEXT    NOT NULL,
  address      TEXT    NOT NULL,
  block_height INTEGER NOT NULL,
    -- Outputs paying the address minus inputs spending from it, in this transaction.
  delta_zat    BIGINT  NOT NULL,
  PRIMARY KEY (address, txid)
);
CREATE INDEX IF NOT EXISTS label_flow_io_txid_idx ON label_flow_io (txid);

CREATE TABLE IF NOT EXISTS label_flow_tx (
  txid               TEXT    PRIMARY KEY,
  block_height       INTEGER NOT NULL,
  timestamp          BIGINT  NOT NULL,
    -- Transparent inputs and outputs naming no labelled address.
  unlabelled_in_zat  BIGINT  NOT NULL,
  unlabelled_out_zat BIGINT  NOT NULL
);
CREATE INDEX IF NOT EXISTS label_flow_tx_height_idx ON label_flow_tx (block_height);

CREATE TABLE IF NOT EXISTS label_flow_state (
  address        TEXT    PRIMARY KEY,
    -- The highest block walked for this address, or -1 before the first.
  through_height INTEGER NOT NULL,
  updated_at     BIGINT  NOT NULL
);
-- The group (`labelGroupOf`) the stored flows count this address under: an exchange id, 'bridge'
-- or 'other'; 'pending' while its transactions are being reclassified, NULL before the first
-- classification. A reader whose build groups it differently does not count the groups involved.
ALTER TABLE label_flow_state ADD COLUMN IF NOT EXISTS grp TEXT;

-- The highest block any row was stored through, and its hash. Checked at the start of every pass:
-- a block that changed below it means a reorg deeper than the reorg depth (or a repaired chain),
-- and the tracker stops rather than keep rows from a dead fork.
CREATE TABLE IF NOT EXISTS label_flow_meta (
  id     BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  height INTEGER NOT NULL,
  hash   TEXT    NOT NULL
);

-- An input whose value this index could not resolve, or a Sprout bundle whose public value was not
-- derived: the transaction's flows may be wrong, so readers count such transactions apart.
ALTER TABLE label_flow_tx ADD COLUMN IF NOT EXISTS unresolved BOOLEAN NOT NULL DEFAULT FALSE;

-- Each stored transaction's exchange flows, classified by `exchangeFlowsOf` when its rows are
-- written, in the same transaction: one row per exchange whose addresses gained or lost in it.
-- `internal` is a move between one exchange's own wallets; its `zat` is the fee. Deleted with the
-- transaction's rows, so a rebuild of the tables clears these too.
CREATE TABLE IF NOT EXISTS label_flow_flow (
  txid         TEXT    NOT NULL REFERENCES label_flow_tx (txid) ON DELETE CASCADE,
  exchange     TEXT    NOT NULL,
  direction    TEXT    NOT NULL CHECK (direction IN ('in', 'out', 'internal')),
  zat          BIGINT  NOT NULL CHECK (zat > 0),
  block_height INTEGER NOT NULL,
  timestamp    BIGINT  NOT NULL,
    -- [{kind, exchange?, zat}], adding up to `zat`; empty on an internal move.
  parts        JSONB   NOT NULL,
  PRIMARY KEY (txid, exchange)
);
CREATE INDEX IF NOT EXISTS label_flow_flow_time_idx ON label_flow_flow (timestamp);
CREATE INDEX IF NOT EXISTS label_flow_flow_largest_idx
  ON label_flow_flow (exchange, zat DESC, txid DESC);
CREATE INDEX IF NOT EXISTS label_flow_flow_zat_idx ON label_flow_flow (zat DESC, txid DESC, exchange DESC);

-- The classifier the stored flows were made by: `version` is the build's `LABEL_FLOW_CLASSIFIER`.
-- When it differs, the tracker reclassifies every stored transaction in height order, moving
-- `through_height`; `done` once it has passed them all. Readers built with another version do not
-- answer; with this one, they count heights at or below `through_height` until `done`.
CREATE TABLE IF NOT EXISTS label_flow_derive (
  id             BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  version        TEXT    NOT NULL,
  through_height INTEGER NOT NULL,
  done           BOOLEAN NOT NULL
);
-- The grouping a reclassification in progress uses (a digest of every address's group): one that
-- changes before it is done restarts it, so it never ends with heights classified two ways.
ALTER TABLE label_flow_derive ADD COLUMN IF NOT EXISTS groups TEXT;

-- A transaction written without its flows (by an image older than `label_flow_flow`, after a
-- rollback) would read as classified. Every writer that classifies sets `label_flow.flows` for its
-- transaction; any other insert sends the next pass back to reclassify everything.
CREATE OR REPLACE FUNCTION label_flow_tx_written() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF coalesce(current_setting('label_flow.flows', true), '') <> 'on' THEN
    UPDATE label_flow_derive SET through_height = -1, done = FALSE;
  END IF;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER label_flow_tx_written AFTER INSERT ON label_flow_tx
  FOR EACH STATEMENT EXECUTE FUNCTION label_flow_tx_written();

-- Transparent coin age, kept by `CoinAgeTracker` in `server/coin-age.ts`: every transparent output
-- ever made, summed by the UTC day of the block that created it and the UTC day of the block that
-- spent it (NULL while unspent). Any day's age distribution is the rows created on or before it
-- and not spent by its end, and those add up to the node's transparent pool at the day's closing
-- block to the zatoshi; the tracker checks exactly that before every commit. Stored only through
-- `coin_age_state.applied_height`, at least the reorg depth below the tip, so no row is ever taken
-- back. A block's day is the latest header day at or below its height (`coin_age_day`), so a day is
-- always a contiguous run of heights even where miner timestamps run backwards across midnight.
CREATE TABLE IF NOT EXISTS coin_age_matrix (
  creation_day DATE   NOT NULL,
  spend_day    DATE,
  value_zat    BIGINT NOT NULL,
  outputs      BIGINT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS coin_age_matrix_key
  ON coin_age_matrix (creation_day, spend_day) NULLS NOT DISTINCT;
-- The unspent rows alone, one per creation day (~3,600 of ~2.9M): what every range's reconciliation
-- and the newest point read, without a pass over the spent rows.
CREATE INDEX IF NOT EXISTS coin_age_matrix_unspent
  ON coin_age_matrix (creation_day) WHERE spend_day IS NULL;

-- Each day's closing height under that rule: the highest block assigned to the day.
CREATE TABLE IF NOT EXISTS coin_age_day (
  day         DATE    PRIMARY KEY,
  last_height INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS coin_age_day_height ON coin_age_day (last_height);

-- Each closed month's last day, read once from the matrix: the value created on each day and still
-- unspent at that day's end. Final once written: a later spend has a later spend day, so it never
-- changes what was unspent at a past day's end. Serves `/v1/analytics/coin-age` without a scan of
-- the matrix per month.
CREATE TABLE IF NOT EXISTS coin_age_month_end (
  as_of        DATE   NOT NULL,
  creation_day DATE   NOT NULL,
  value_zat    BIGINT NOT NULL,
  outputs      BIGINT NOT NULL,
  PRIMARY KEY (as_of, creation_day)
);

CREATE TABLE IF NOT EXISTS coin_age_state (
  id             BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  applied_height INTEGER NOT NULL,
  applied_day    DATE,
  updated_at     BIGINT  NOT NULL
);

-- The mempool recorder (`server/mempool-recorder.ts`, the primary on mainnet only): every
-- transaction this explorer's node held in its mempool while the recorder was watching, so a later
-- read can state how long transactions waited to be mined, as our node saw it. One node's view,
-- never the network's. Txids are public chain data; nothing here is about a visitor. Kept forever:
-- it cannot be rebuilt.
--
-- Nothing about mining is stored here. The read side joins `tx` (txid → block_height) and `block`
-- (received_at) at read time, so a reorg is the follower's rollback and nothing can disagree with
-- the index. A wait ends at `mempool_tip_seen.seen_at`, our node's tip as the recorder first polled
-- it, on the clock `first_seen` is on; never the miner's header time.
--
-- The read side's rules, stated here because this storage exists for them:
--  * A block is covered only when (a) one watch span (`mempool_watch_coverage`) contains the 15 s
--    before it and both its stamps (`received_at`, `seen_at`), and (b) `mempool_tip_seen` holds its
--    hash and `block.received_at - mempool_tip_seen.seen_at <= 15`. (b) leaves out a block the
--    follower stored long after our node had it.
--  * In a covered block every non-coinbase transaction is exactly one of: measured, unseen (no row
--    here: mined faster than we poll, or never relayed to our node), or censored
--    (`censored_reason`). Censored rows are counted and left out of the percentiles.
--  * A transaction without a row, or with NULL `fee_zat` or `logical_actions`, belongs to a
--    `unknown` fee tier, never to a guessed one.
--  `server/mempool-waits.ts` applies them, into the `mempool_wait_*` tables below.
CREATE TABLE IF NOT EXISTS mempool_tx (
  txid             TEXT    PRIMARY KEY,   -- as tx.txid, so the join is a primary-key probe
  -- The node's `time`: when OUR node accepted it (unix s). NULL when the node gave none or 0.
  -- Never moves later: a re-admission (reorg, eviction and return) keeps the earliest.
  first_seen       BIGINT,
  entry_height     INTEGER,               -- the node's `height`: its tip when it accepted it
  first_polled_at  BIGINT  NOT NULL,      -- our first poll that listed it (audit)
  span_id          INTEGER NOT NULL,      -- the watch span that first listed it
  -- Why `first_seen` is not a measurement, or NULL when it is one. 'no-node-time': the node gave
  -- no time. 'present-before-watch': listed with a time before the span began, so it arrived
  -- while we were not watching (a gap, a restart, or the first span). A row once trustworthy
  -- stays so: a later listing never censors what an earlier span measured.
  censored_reason  TEXT    CHECK (censored_reason IN ('no-node-time', 'present-before-watch')),
  size_bytes       INTEGER,               -- the node's `size`
  fee_zat          BIGINT,                -- the node's `fee` ×1e8; NULL if it gave none
  -- ZIP 317 logical actions from the transaction body, filled after the insert by a separate
  -- bounded queue. NULL: not fetched yet, or not knowable (never a guess).
  logical_actions  INTEGER,
  -- ZIP 317's conventional fee at its Active marginal fee (5,000 zat per action; the domain's
  -- ZIP317_MARGINAL_FEE_ZAT, pinned equal by a test). Unknown actions stay NULL: GREATEST(2, NULL)
  -- is 2 in Postgres, which would state a fee for a transaction we never measured. ZIP 2009
  -- (Proposed) names 1,000 zat per action from block 3,590,000; it is not what this column holds.
  conventional_fee_zat BIGINT GENERATED ALWAYS AS (
    CASE WHEN logical_actions IS NULL THEN NULL ELSE 5000 * GREATEST(2, logical_actions) END
  ) STORED,
  gone_at          BIGINT,                -- first poll it was absent from; NULL while held
  gone_tip_height  INTEGER,               -- our node's tip at that poll
  gone_exact       BOOLEAN,               -- false: it left during a gap (gone_at = next span start)
  readded          INTEGER NOT NULL DEFAULT 0  -- times it left and came back
);
-- The privacy kind (transparent, mixed or shielded: the domain's `txKind`), filled from the same body
-- as `logical_actions` and read by `/v1/mempool/transactions`. NULL: not classified yet, never a
-- default. No CHECK: adding one scans the table under its lock. On a live database add the column by
-- hand first with a short `lock_timeout`: this line then changes nothing, though it still takes the
-- lock for a moment, so not while a dump runs. The recorder and the API both run without the column.
ALTER TABLE mempool_tx ADD COLUMN IF NOT EXISTS kind TEXT;
-- The rows still held: what a new span reconciles against its first listing.
CREATE INDEX IF NOT EXISTS mempool_tx_held ON mempool_tx (txid) WHERE gone_at IS NULL;
CREATE INDEX IF NOT EXISTS mempool_tx_polled_brin ON mempool_tx USING brin (first_polled_at);
-- The newest rows, read every second by the live stream (`server/stream/`). The index above covers
-- them only after a vacuum: until then a read of the last minutes scans everything newer than it.
CREATE INDEX IF NOT EXISTS mempool_tx_polled ON mempool_tx (first_polled_at);

-- The transparent side of each pending transaction, from the body the recorder reads for the kind; the
-- live stream (`server/stream/`) tells watched addresses from it. A buffer, not a record: a row goes an
-- hour after its transaction left, and the chain tables hold what was mined. Written by
-- `server/mempool-transparent.ts`.
CREATE TABLE IF NOT EXISTS mempool_transparent (
  txid    TEXT  PRIMARY KEY,
  spends  JSONB NOT NULL,   -- [[txid, output index], ...]
  pays    JSONB NOT NULL    -- [[output index, address or post-quantum lock or null, zatoshis], ...]
);

-- Continuous runs of successful polls. No successful poll for 10 s ends a span at its last poll;
-- nothing inside a gap is a measurement. `closed_at` is NULL while open.
CREATE TABLE IF NOT EXISTS mempool_watch_span (
  id            SERIAL  PRIMARY KEY,
  started_at    BIGINT  NOT NULL,   -- first successful poll (unix s)
  last_poll_at  BIGINT  NOT NULL,   -- last successful poll
  closed_at     BIGINT,
  polls         INTEGER NOT NULL
);
-- Where each span ends, for the read side: a closed span at its close; the open span at now while
-- its last poll is within the 10 s gap (SPAN_GAP_SEC in the recorder), else at its last poll (a
-- process that died with its span open).
CREATE OR REPLACE VIEW mempool_watch_coverage AS
SELECT id,
       started_at,
       CASE
         WHEN closed_at IS NOT NULL THEN closed_at
         WHEN floor(extract(epoch FROM now()))::bigint - last_poll_at <= 10
           THEN floor(extract(epoch FROM now()))::bigint
         ELSE last_poll_at
       END AS ended_at
  FROM mempool_watch_span;

-- When the recorder first saw each tip, by block hash (a reorged height is another row). Our poll
-- time, within the poll interval of our node accepting the block. The coverage rule above uses it.
CREATE TABLE IF NOT EXISTS mempool_tip_seen (
  hash     TEXT    PRIMARY KEY,
  height   INTEGER NOT NULL,
  seen_at  BIGINT  NOT NULL,
  span_id  INTEGER NOT NULL
);
-- The newest tip, read every second by the live stream (`server/stream/`).
CREATE INDEX IF NOT EXISTS mempool_tip_seen_at ON mempool_tip_seen (seen_at);

-- How long transactions waited to be mined, per UTC day, kept by `MempoolWaitTracker` from the
-- recorder's tables above and read by `/v1/mempool/waits`. API-owned. Exact counts, because a
-- percentile over several days cannot come from the days' percentiles.
--
-- A day is the blocks our follower stored during it (`block.received_at`). One row per distinct
-- wait: seconds from `first_seen` to `seen_at`, and blocks from the tip it arrived at.
CREATE TABLE IF NOT EXISTS mempool_wait_daily (
  day           DATE    NOT NULL,
  kind          TEXT    NOT NULL CHECK (kind IN ('transparent', 'mixed', 'shielded')),
  fee_tier      TEXT    NOT NULL CHECK (fee_tier IN ('under-1000', '1000-4999', '5000-plus', 'unknown')),
  wait_s        INTEGER NOT NULL CHECK (wait_s >= 0),
  blocks_waited INTEGER NOT NULL CHECK (blocks_waited >= 1),
  txs           INTEGER NOT NULL,
  PRIMARY KEY (day, kind, fee_tier, wait_s, blocks_waited)
);

-- What became of the transactions first seen on a day, mined or not, so a wait "of those mined" is
-- never read as a wait of all. Only arrivals the recorder watched. Both counts are as of the day's
-- `computed_at`: one that left and is mined days later stays `left_unmined`.
CREATE TABLE IF NOT EXISTS mempool_arrival_daily (
  day          DATE    NOT NULL,
  fee_tier     TEXT    NOT NULL CHECK (fee_tier IN ('under-1000', '1000-4999', '5000-plus', 'unknown')),
  seen         INTEGER NOT NULL,
  left_unmined INTEGER NOT NULL,   -- gone from our node, in no block we hold
  still_held   INTEGER NOT NULL,   -- held, or gone at a block not indexed yet
  PRIMARY KEY (day, fee_tier)
);

-- One row per computed day. `blocks` is every block of the chain in it, from the day before's
-- `last_height` forward, whatever the recorder saw; `txs_*` are non-coinbase transactions. Covered
-- plus the four uncovered reasons is the whole, and measured + unseen + censored + inconsistent is
-- `txs_covered`. A day without a block has `last_height = first_height - 1`. `final`: over, past
-- the reorg depth, and computed since, so its waits are settled. It is computed again under a new
-- `definition_version`, and about daily while `still_held` is not 0, which changes only arrivals.
CREATE TABLE IF NOT EXISTS mempool_wait_day (
  day                 DATE    PRIMARY KEY,
  first_height        INTEGER NOT NULL,
  last_height         INTEGER NOT NULL,
  blocks              INTEGER NOT NULL,
  blocks_covered      INTEGER NOT NULL,
  blocks_tip_not_seen INTEGER NOT NULL,   -- another block followed before the next poll
  blocks_not_watching INTEGER NOT NULL,
  blocks_late_indexing INTEGER NOT NULL,
  blocks_no_stamp     INTEGER NOT NULL,
  txs                 INTEGER NOT NULL,
  txs_covered         INTEGER NOT NULL,
  txs_tip_not_seen    INTEGER NOT NULL,
  txs_not_watching    INTEGER NOT NULL,
  txs_late_indexing   INTEGER NOT NULL,
  txs_no_stamp        INTEGER NOT NULL,
  measured            INTEGER NOT NULL,
  unseen              INTEGER NOT NULL,
  censored            INTEGER NOT NULL,
  inconsistent        INTEGER NOT NULL,   -- times or heights that contradict the block
  definition_version  INTEGER NOT NULL,
  computed_at         BIGINT  NOT NULL,
  final               BOOLEAN NOT NULL,
  CHECK (measured + unseen + censored + inconsistent = txs_covered)
);

-- Where each confirmed non-coinbase transaction's fee sits against ZIP 317's conventional fee,
-- per UTC day, kept by `FeeConventionTracker` in `server/fee-convention.ts` and read by
-- `/v1/analytics/fee-convention`. API-owned, like the tables above: a rollup of `tx`,
-- `tx_transparent_io` and `block`, so the follower is untouched.
--
-- Logical actions come from `zip317FromIndex` (`src/domain/fee-convention.ts`), or from the node's
-- bytes for the transactions the index cannot split. Buckets use P = max(2, logical actions).
-- `direction` is a mixed transaction's (from `tx.direction`, 'unrecorded' while NULL) and '' for
-- every other kind. `unmeasured` holds every transaction whose actions or fee are not known, and
-- every transaction of a (day, version) cell in which any one failed a consistency check: a cell
-- with a detected inconsistency publishes no counts. So Σ txs over buckets is the day's
-- non-coinbase transactions of that kind.
CREATE TABLE IF NOT EXISTS fee_convention_daily (
  day             DATE    NOT NULL,
  kind            TEXT    NOT NULL CHECK (kind IN ('transparent', 'mixed', 'shielded')),
  direction       TEXT    NOT NULL CHECK (direction IN
                    ('', 'shielding', 'unshielding', 'indeterminate', 'unrecorded')),
  bucket          TEXT    NOT NULL CHECK (bucket IN ('zero', 'below-400', 'below-1000', 'at-1000',
                    'below-5000', 'at-5000', 'above-5000', 'unmeasured')),
  txs             INTEGER NOT NULL,
  -- Sums over the bucket's transactions; 0 on `unmeasured`.
  logical_actions BIGINT  NOT NULL,
  fee_zat         BIGINT  NOT NULL,
  convention_zat  BIGINT  NOT NULL,   -- Σ 5,000 × P
  PRIMARY KEY (day, kind, direction, bucket)
);

-- The day's single largest payment above the convention, per kind and direction. `count` is how
-- many transactions paid exactly that much above it: a txid is named only when it is 1.
CREATE TABLE IF NOT EXISTS fee_convention_day_extreme (
  day            DATE    NOT NULL,
  kind           TEXT    NOT NULL,
  direction      TEXT    NOT NULL,
  max_excess_zat BIGINT  NOT NULL,
  txid           TEXT    NOT NULL,
  count          INTEGER NOT NULL,
  PRIMARY KEY (day, kind, direction)
);

-- One row per computed day: the walk's resume point, the definition it was computed under, and
-- why anything in it is unmeasured. `inconsistent_versions` are the poisoned (day, version) cells.
-- `cross_check_mismatches` counts transactions the mempool recorder measured from node bytes whose
-- count disagrees with ours; any mismatch makes the whole day unmeasured.
CREATE TABLE IF NOT EXISTS fee_convention_day_state (
  day                    DATE      PRIMARY KEY,
  computed_at            BIGINT    NOT NULL,
  definition_version     INTEGER   NOT NULL,
  txs                    INTEGER   NOT NULL,
  unmodelled             INTEGER   NOT NULL,   -- unknown layout, or past an unverified upgrade
  inconsistent           INTEGER   NOT NULL,
  inconsistent_versions  INTEGER[] NOT NULL,
  pending_bytes          INTEGER   NOT NULL,   -- awaiting the node's bytes, counted unmeasured
  cross_checked          INTEGER   NOT NULL,
  cross_check_mismatches INTEGER   NOT NULL
);
-- Transactions with no derived fee (an unresolved input): counted unmeasured, and named in coverage.
ALTER TABLE fee_convention_day_state ADD COLUMN IF NOT EXISTS no_fee INTEGER NOT NULL DEFAULT 0;

-- Transparent byte totals from the node for the transactions the index cannot split (an OP_RETURN
-- or other variable-length output beside inputs). Keyed with the block hash: from v5 the txid
-- commits to no scriptSig (ZIP 244), so a reorg could re-mine the same txid with other input
-- bytes, and a row whose hash no longer matches its block is fetched again. `residual_bytes` is
-- the index's own total; the node's must equal it, or the row is `disagrees` and unmeasured.
CREATE TABLE IF NOT EXISTS fee_convention_tx_bytes (
  txid           TEXT    PRIMARY KEY,
  block_hash     TEXT    NOT NULL,
  day            DATE    NOT NULL,
  residual_bytes INTEGER NOT NULL,
  input_bytes    INTEGER,
  output_bytes   INTEGER,
  status         TEXT    NOT NULL CHECK (status IN ('pending', 'fetched', 'failed', 'disagrees')),
  attempts       INTEGER NOT NULL DEFAULT 0,
  updated_at     BIGINT  NOT NULL
);
CREATE INDEX IF NOT EXISTS fee_convention_tx_bytes_pending
  ON fee_convention_tx_bytes (day DESC) WHERE status = 'pending';

-- Every attestation check of the zero-indexer hub's enclave, one row each, written by the API's
-- primary every ten minutes (`server/attestation/`). A failure is stored like a success. Status
-- and reason are stored together; the reason decides the status (`domain/enclave-attestation.ts`).
-- PCR0..2 are set only when the evidence verified. `document` (the COSE bytes as received) is kept
-- for the newest check and for each check whose PCR0..2 changed (`keep_document`); `nonce` is the
-- base64 we sent, so a kept document can be re-verified by anyone.
CREATE TABLE IF NOT EXISTS enclave_attestation_check (
  id                 BIGSERIAL PRIMARY KEY,
  endpoint           TEXT    NOT NULL,
  checked_at         BIGINT  NOT NULL,
  evidence_status    TEXT    NOT NULL CHECK (evidence_status IN ('verified', 'failed', 'unreachable')),
  evidence_reason    TEXT    NOT NULL,
  connection_status  TEXT    NOT NULL CHECK (connection_status IN ('bound', 'mismatch', 'not-checked')),
  connection_reason  TEXT    NOT NULL,
  release_status     TEXT    NOT NULL CHECK (release_status IN ('not-checked')),
  release_reason     TEXT    NOT NULL,
  pcr0               TEXT,
  pcr1               TEXT,
  pcr2               TEXT,
  document_sha256    TEXT,
  tls_cert_sha256    TEXT,
  document_timestamp BIGINT,
  claimed_commit     TEXT,
  nonce              TEXT    NOT NULL,
  document           BYTEA,
  keep_document      BOOLEAN NOT NULL DEFAULT false,
  -- All three or none, and only on verified evidence.
  CHECK ((pcr0 IS NULL AND pcr1 IS NULL AND pcr2 IS NULL)
      OR (pcr0 IS NOT NULL AND pcr1 IS NOT NULL AND pcr2 IS NOT NULL
          AND evidence_status = 'verified'))
);
CREATE INDEX IF NOT EXISTS enclave_attestation_check_endpoint_time
  ON enclave_attestation_check (endpoint, checked_at DESC);

-- Quantum readiness (`server/quantum.ts`), kept by the primary's quantum tracker, never the
-- follower. One row per UTC day of the block read: the transparent pool split by whether the
-- public key behind it is on chain, rewritten each hour until the day ends. A read whose four
-- parts do not add up to `transparent_pool_zat` is never stored.
CREATE TABLE IF NOT EXISTS quantum_key_status_day (
  day                  DATE    PRIMARY KEY,
  height               INTEGER NOT NULL,
  block_timestamp      BIGINT  NOT NULL,
  transparent_pool_zat BIGINT  NOT NULL,
  key_on_chain_zat     BIGINT  NOT NULL,
  key_on_chain_addr    INTEGER NOT NULL,
  never_spent_zat      BIGINT  NOT NULL,
  never_spent_addr     INTEGER NOT NULL,
  other_scripts_zat    BIGINT  NOT NULL,
  post_quantum_zat     BIGINT  NOT NULL,
  post_quantum_addr    INTEGER NOT NULL,
  computed_at          BIGINT  NOT NULL,
  CHECK (key_on_chain_zat + never_spent_zat + other_scripts_zat + post_quantum_zat
         = transparent_pool_zat)
);

-- The newest cost of a post-quantum spend against a legacy one (`QuantumSpendCost`), one row,
-- rewritten hourly by the same tracker.
CREATE TABLE IF NOT EXISTS quantum_spend_cost (
  id          BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  computed_at BIGINT  NOT NULL,
  cost        JSONB   NOT NULL
);

-- Transparent balances in the past (`server/past-balances.ts`), kept by the API's primary.
--
-- A busy address's balance at the end of some block, about every 5,000 of its rows, so a balance
-- at any height is a short sum from the nearest one below. Only blocks past reorg depth get one.
CREATE TABLE IF NOT EXISTS address_balance_checkpoint (
  address     TEXT    NOT NULL,
  height      INTEGER NOT NULL,
  balance_zat BIGINT  NOT NULL CHECK (balance_zat >= 0),
  PRIMARY KEY (address, height)
);
-- Every address touched up to here has the checkpoints it is due.
CREATE TABLE IF NOT EXISTS address_balance_checkpoint_state (
  id             BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  scanned_height INTEGER NOT NULL
);

-- The rich list at each finished month's highest block. `month` is the month's first day. The two
-- arrays follow BAND_BOUNDARIES_ZEC. A row is written only when its balances and the unattributed
-- value add up to the transparent pool at that block.
CREATE TABLE IF NOT EXISTS rich_list_month (
  month            DATE      PRIMARY KEY,
  height           INTEGER   NOT NULL,
  unattributed_zat BIGINT    NOT NULL,
  band_addresses   INTEGER[] NOT NULL,
  band_zat         BIGINT[]  NOT NULL,
  top10_zat        BIGINT    NOT NULL,
  top100_zat       BIGINT    NOT NULL,
  top1000_zat      BIGINT    NOT NULL,
  CHECK (cardinality(band_addresses) = 7 AND cardinality(band_zat) = 7)
);
CREATE TABLE IF NOT EXISTS rich_list_month_top (
  month       DATE     NOT NULL,
  position    SMALLINT NOT NULL,
  address     TEXT     NOT NULL,
  balance_zat BIGINT   NOT NULL,
  PRIMARY KEY (month, position)
);
