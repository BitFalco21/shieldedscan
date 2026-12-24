import type { Pool } from "pg";
import { canonicalPqAddress } from "@/domain";
import { CHAIN_NETWORK } from "./chain-network";

/**
 * Post-quantum addresses holding ZEC, for the rich list.
 *
 * `chain_address_balance` is keyed by the address an output names, and a post-quantum output names
 * none: it carries a lock, and its `tu` address is derived from it. So these holders are read from
 * their own partial index (`tx_transparent_io_pq_lock_idx`) and merged into the list where it is
 * read. `chain_rich_list_meta.unattributed_zat` counts them, and a reader that lists them takes
 * them out of it.
 */
export interface PqBalance {
  address: string;
  balanceZat: number;
  receivedZat: number;
  firstHeight: number;
  lastHeight: number;
  txCount: number;
}

type Query = Pick<Pool, "query">;

const PQ_BALANCES_SQL = `
  SELECT pq_lock,
         sum(CASE WHEN io = 'out' THEN value_zat ELSE -value_zat END)::bigint AS balance_zat,
         sum(value_zat) FILTER (WHERE io = 'out')::bigint AS received_zat,
         min(block_height) AS first_height, max(block_height) AS last_height,
         count(DISTINCT txid)::int AS tx_count
    FROM tx_transparent_io
   WHERE pq_lock IS NOT NULL AND block_height <= $1
   GROUP BY pq_lock
  HAVING sum(CASE WHEN io = 'out' THEN value_zat ELSE -value_zat END) > 0`;

interface Row {
  pq_lock: string;
  balance_zat: number;
  received_zat: number;
  first_height: number;
  last_height: number;
  tx_count: number;
}

/** Long enough to share one read between a block's readers; a reorg at one height ages out. */
const TTL_MS = 60_000;

const held = new WeakMap<
  object,
  { height: number; at: number; balances: Promise<readonly PqBalance[]> }
>();

/**
 * Every post-quantum address with a balance at `height`, in the rich list's order. The read walks
 * every post-quantum row, so callers at one height share it. A failure is never held.
 */
export function pqBalancesAt(pool: Query, height: number): Promise<readonly PqBalance[]> {
  const cached = held.get(pool);
  if (cached && cached.height === height && Date.now() - cached.at < TTL_MS) return cached.balances;
  const balances = pool.query<Row>(PQ_BALANCES_SQL, [height]).then(({ rows }) =>
    rows
      .map<PqBalance>((r) => ({
        address: canonicalPqAddress(r.pq_lock, CHAIN_NETWORK),
        balanceZat: Number(r.balance_zat),
        receivedZat: Number(r.received_zat),
        firstHeight: r.first_height,
        lastHeight: r.last_height,
        txCount: r.tx_count,
      }))
      .sort(byBalance),
  );
  held.set(pool, { height, at: Date.now(), balances });
  balances.catch(() => {
    if (held.get(pool)?.balances === balances) held.delete(pool);
  });
  return balances;
}

interface Position {
  address: string;
  balanceZat: number;
}

const isPq = (address: string): boolean => address.startsWith("tu");

/**
 * The list's order: balance descending, then address ascending. Addresses are compared here only
 * when one is post-quantum: legacy ones (`t1…`, `t3…`) all sort before `tu…`, and two legacy ones
 * never meet, since Postgres orders those under its own collation.
 */
export function byBalance(a: Position, b: Position): number {
  if (a.balanceZat !== b.balanceZat) return b.balanceZat - a.balanceZat;
  if (isPq(a.address) !== isPq(b.address)) return isPq(a.address) ? 1 : -1;
  return a.address < b.address ? -1 : a.address > b.address ? 1 : 0;
}

/** How many post-quantum holders sit strictly ahead of a position in the list. */
export function pqAhead(balances: readonly PqBalance[], position: Position): number {
  return balances.filter((b) => byBalance(b, position) < 0).length;
}

/** Two runs in the list's order as one. Rows of `legacy` keep the order they arrive in. */
export function mergeByBalance<T extends Position>(legacy: readonly T[], pq: readonly T[]): T[] {
  const merged: T[] = [];
  let i = 0;
  let j = 0;
  while (i < legacy.length || j < pq.length) {
    const a = legacy[i];
    const b = pq[j];
    if (b === undefined || (a !== undefined && byBalance(a, b) < 0)) {
      merged.push(a!);
      i += 1;
    } else {
      merged.push(b);
      j += 1;
    }
  }
  return merged;
}

/**
 * Run a rich-list read against the post-quantum balances of the block it was read at. The legacy
 * balances move with every block, so the read states its own height and runs again when a block
 * landed in between; both halves then describe one block.
 */
export async function atOneHeight<T extends { height: number }>(
  pool: Query,
  read: (pq: readonly PqBalance[]) => Promise<T>,
): Promise<{ result: T; pq: readonly PqBalance[] }> {
  const { rows } = await pool.query<{ computed_height: number }>(
    "SELECT computed_height FROM chain_rich_list_meta",
  );
  let height = rows[0]?.computed_height ?? 0;
  for (let attempt = 0; ; attempt++) {
    const pq = await pqBalancesAt(pool, height);
    const result = await read(pq);
    if (result.height === height) return { result, pq };
    if (attempt === 3) throw new Error("the rich list moved on every read");
    height = result.height;
  }
}
