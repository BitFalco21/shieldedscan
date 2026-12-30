import { ZNS_MAX_LAG_BLOCKS, type ZnsRegistration } from "@/domain";

/**
 * What the last good read of the name registry says about each name, and the one set of rules for
 * answering from it. The primary's tracker builds the table, every replica holds a copy, and the
 * name page and `/v1/names` both answer through the functions below, so they cannot disagree about
 * where a name points or about when a copy is too old to say.
 */

/** Past this the table is withheld: a registry we cannot read is not a current one. */
export const MAX_NAMES_AGE_SECONDS = 10 * 60;

/** A registration that passed every check, and when it lapses, judged when a lookup is answered. */
export interface PublishedName {
  registration: ZnsRegistration;
  /** Unix seconds, or null for a registration that never expires. */
  expiresAt: number | null;
}

export interface ZnsNameTable {
  /** When the read of the registry began, unix seconds. */
  asOf: number;
  indexerHeight: number;
  /** Our indexed tip, which the registry's height and every binding were compared with. */
  tipHeight: number;
  byName: ReadonlyMap<string, PublishedName>;
  /** Names the registry no longer lists, whose last action is a release on our chain. */
  releasedNames: ReadonlySet<string>;
  /** Names the registry lists or binds in a way that failed a check. */
  unverifiedNames: ReadonlySet<string>;
  /** Rows too broken to name anybody: a name we do not hold may be one of them. */
  unnamedRows: number;
}

/** Whoever holds a table: the primary's tracker, or a replica's copy of it. */
export interface ZnsNameSource {
  current(): ZnsNameTable | null;
}

/** Why the table may not be answered from, or null when it may. */
export function withheldReason(table: ZnsNameTable, nowSeconds: number): "age" | "lag" | null {
  // An `asOf` ahead of the clock says as little about its age as one far behind.
  if (Math.abs(nowSeconds - table.asOf) > MAX_NAMES_AGE_SECONDS) return "age";
  return table.tipHeight - table.indexerHeight > ZNS_MAX_LAG_BLOCKS ? "lag" : null;
}

const isInForce = ({ expiresAt }: PublishedName, nowSeconds: number): boolean =>
  expiresAt === null || expiresAt > nowSeconds;

/** The registration in force for a name: the only thing an address may be read from. */
export function registrationInForce(
  table: ZnsNameTable,
  name: string,
  nowSeconds: number,
): ZnsRegistration | null {
  if (withheldReason(table, nowSeconds) !== null) return null;
  const hit = table.byName.get(name);
  return hit !== undefined && isInForce(hit, nowSeconds) ? hit.registration : null;
}

export type ZnsResolution =
  | { status: "registered"; entry: PublishedName }
  | { status: "expired"; entry: PublishedName }
  | { status: "released" | "unregistered" | "unverified" };

/**
 * What can be said about a name, or null when nothing can: the table is withheld, or it does not
 * hold the name while the registry served a row we could not put a name to.
 */
export function resolveZnsName(
  table: ZnsNameTable,
  name: string,
  nowSeconds: number,
): ZnsResolution | null {
  if (withheldReason(table, nowSeconds) !== null) return null;
  const entry = table.byName.get(name);
  if (entry !== undefined) {
    const inForce = registrationInForce(table, name, nowSeconds) !== null;
    return { status: inForce ? "registered" : "expired", entry };
  }
  if (table.unverifiedNames.has(name)) return { status: "unverified" };
  if (table.unnamedRows > 0) return null;
  return { status: table.releasedNames.has(name) ? "released" : "unregistered" };
}
