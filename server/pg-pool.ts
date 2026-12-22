import { Pool, type PoolClient, type PoolConfig } from "pg";

/**
 * Construct a `pg` pool from an optional connection string plus options.
 *
 * Passing `connectionString: undefined` explicitly does not fall back to the `PG*` environment
 * variables, so the key is omitted when no connection string is given. One helper keeps every
 * caller from re-spelling that conditional (and from dropping the options spread with it).
 */
export function createPool(connection: string | undefined, opts: PoolConfig = {}): Pool {
  const pool = new Pool(connection ? { connectionString: connection, ...opts } : { ...opts });
  // A connection that drops while idle (Postgres restarting) is reported here, and an error event
  // nobody listens to ends the process. The pool has already discarded it and opens another.
  pool.on("error", (error) => console.error(`idle database connection lost: ${error.message}`));
  return pool;
}

/**
 * Roll back a transaction that failed, from its `catch`. A ROLLBACK that itself fails (the
 * connection is already gone) is ignored, so the error that caused it is the one that propagates.
 */
export async function rollbackQuietly(client: Pick<PoolClient, "query">): Promise<void> {
  await client.query("ROLLBACK").catch(() => undefined);
}
