-- What the hourly check of public light wallet servers found (server/wallet-check/).
--
-- Created by hand, by the owner of the database: the process that writes them parses strangers' bytes,
-- so its role may only read and write these two tables, and never creates any. Times are unix seconds.
-- Nothing here concerns a visitor: the hosts are public servers that we asked.

CREATE TABLE IF NOT EXISTS wallet_check_run (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  started_at    BIGINT  NOT NULL,
  finished_at   BIGINT  NOT NULL,
  from_height   INTEGER NOT NULL,
  to_height     INTEGER NOT NULL CHECK (to_height >= from_height),
  to_hash       TEXT,
  shielded_txs  INTEGER NOT NULL,
  -- Why the run judges nobody; NULL for a run that counts.
  void_reason   TEXT
);
CREATE INDEX IF NOT EXISTS wallet_check_run_started_idx ON wallet_check_run (started_at DESC);

CREATE TABLE IF NOT EXISTS wallet_check_result (
  run_id         BIGINT  NOT NULL REFERENCES wallet_check_run (id) ON DELETE CASCADE,
  host           TEXT    NOT NULL,
  state          TEXT    NOT NULL CHECK (state IN ('complete', 'behind', 'warning', 'no_answer')),
  -- Ours, never the server's own words; only for no_answer.
  reason         TEXT,
  -- Only for a warning: the kinds of fault that a later run saw again in the same blocks. NULL until one
  -- has asked; empty when nothing repeated. Only these kinds are published.
  confirmed_kinds TEXT[],
  tries          INTEGER NOT NULL,
  -- What the server says of itself, cleaned where it is read.
  software       TEXT,
  version        TEXT,
  tip            BIGINT,
  first_byte_ms  INTEGER,
  -- Our own newest block at the moment the server told us its own: what "behind" is measured against.
  node_tip       INTEGER NOT NULL,
  -- The blocks it was held against; NULL when there was none. The next run goes on from there.
  compared_from  INTEGER,
  compared_to    INTEGER,
  fault_count    INTEGER NOT NULL,
  -- The first of them; fault_count is the true number.
  faults         JSONB   NOT NULL,
  -- Fields of the format we do not know: for us to look at.
  unknown_fields TEXT[]  NOT NULL,
  PRIMARY KEY (run_id, host)
);
CREATE INDEX IF NOT EXISTS wallet_check_result_host_idx ON wallet_check_result (host, run_id DESC);
