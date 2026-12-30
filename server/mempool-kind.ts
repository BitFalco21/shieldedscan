import type { Pool } from "pg";
import { isOneOf, MEMPOOL_WAIT_KINDS, type MempoolWaitKind } from "@/domain";
import { classifyTxKind, parseTransaction } from "@/data/chain/parse";
import type { RpcTransaction } from "@/data/chain/rpc-types";

/**
 * A pending transaction's privacy kind: classified once by the recorder from the body it fetches,
 * stored in `mempool_tx.kind`, and read back for a whole listing at a time.
 */

export type MempoolKind = MempoolWaitKind;

/** The kind the rest of the site gives this body; null when it cannot be read, never a default. */
export function mempoolKindOf(body: RpcTransaction): MempoolKind | null {
  try {
    const kind = classifyTxKind(parseTransaction(body, 0, 0));
    // A coinbase is never pending: one here is not a body to describe.
    return kind === "coinbase" ? null : kind;
  } catch {
    return null;
  }
}

/** The stored kinds of these transactions; one with none yet is absent, never defaulted. */
export async function loadMempoolKinds(
  pool: Pick<Pool, "query">,
  txids: readonly string[],
): Promise<Map<string, MempoolKind>> {
  const { rows } = await pool.query<{ txid: string; kind: string }>(
    "SELECT txid, kind FROM mempool_tx WHERE txid = ANY($1::text[]) AND kind IS NOT NULL",
    [txids],
  );
  return new Map(
    rows.flatMap(({ txid, kind }) => (isOneOf(MEMPOOL_WAIT_KINDS, kind) ? [[txid, kind]] : [])),
  );
}
