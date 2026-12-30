import { Hono } from "hono";
import { parseZnsName, type ZnsRegistration } from "@/domain";
import { readJsonCapped } from "./body-limit";
import type { PrimaryLink } from "./live-state";
import type { PublishedName, ZnsNameSource, ZnsNameTable } from "./zns-names";

/**
 * How a replica holds the name table: it copies the whole of it from the primary on a timer and
 * answers from the copy, so a lookup reaches neither the primary nor the registry.
 *
 * The copy keeps the time the registry was read, and is judged by it (`withheldReason`): copying
 * makes nothing newer. A primary that is down, restarting without a snapshot yet, or of a version
 * whose table this one does not recognise changes nothing here; the copy ages out ten minutes after
 * the registry was read, and until a new one arrives every lookup is refused.
 */

/** Token-gated like everything under `/chain`: it is the whole list, which `/v1` never gives. */
export const ZNS_NAMES_PATH = "/chain/zns/names";

/** Raised whenever a field changes meaning: a replica takes only the version it knows. */
const VERSION = 1;
const POLL_MS = 10_000;
/** The registry walk stops at 20,000 names, about 600 bytes each here. */
const MAX_BYTES = 16 * 1024 * 1024;

type WireName = ZnsRegistration & { expiresAt: number | null };

export function znsNamesRoutes(source: ZnsNameSource): Hono {
  const app = new Hono();
  app.get(ZNS_NAMES_PATH, (c) => {
    c.header("Cache-Control", "no-store");
    const table = source.current();
    if (table === null) return c.json({ error: "name registry unavailable" }, 503);
    return c.json({
      version: VERSION,
      asOf: table.asOf,
      indexerHeight: table.indexerHeight,
      tipHeight: table.tipHeight,
      names: [...table.byName.values()].map(({ registration, expiresAt }): WireName => ({
        ...registration,
        expiresAt,
      })),
      released: [...table.releasedNames],
      unverified: [...table.unverifiedNames],
      unnamedRows: table.unnamedRows,
    });
  });
  return app;
}

const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isName = (v: unknown): v is string => typeof v === "string" && parseZnsName(v) === v;

function parseWireName(value: unknown): PublishedName | null {
  if (typeof value !== "object" || value === null) return null;
  const { name, address, txid, height, timestamp, lastAction, expiresAt } = value as Record<
    string,
    unknown
  >;
  if (
    !isName(name) ||
    typeof address !== "string" ||
    !address.startsWith("u1") ||
    typeof txid !== "string" ||
    !/^[0-9a-f]{64}$/.test(txid) ||
    !isCount(height) ||
    !isCount(timestamp) ||
    (lastAction !== "CLAIM" && lastAction !== "UPDATE") ||
    (expiresAt !== null && !isCount(expiresAt))
  ) {
    return null;
  }
  return { registration: { name, address, txid, height, timestamp, lastAction }, expiresAt };
}

/** Whole or not at all: one entry this version cannot read says the rest may be misread too. */
export function parseZnsNames(body: unknown): ZnsNameTable | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  if (
    b.version !== VERSION ||
    !isCount(b.asOf) ||
    !isCount(b.indexerHeight) ||
    !isCount(b.tipHeight) ||
    !isCount(b.unnamedRows) ||
    !Array.isArray(b.names) ||
    !Array.isArray(b.released) ||
    !b.released.every(isName) ||
    !Array.isArray(b.unverified) ||
    !b.unverified.every(isName)
  ) {
    return null;
  }
  const byName = new Map<string, PublishedName>();
  for (const raw of b.names) {
    const entry = parseWireName(raw);
    if (entry === null || byName.has(entry.registration.name)) return null;
    byName.set(entry.registration.name, entry);
  }
  return {
    asOf: b.asOf,
    indexerHeight: b.indexerHeight,
    tipHeight: b.tipHeight,
    byName,
    releasedNames: new Set(b.released),
    unverifiedNames: new Set(b.unverified),
    unnamedRows: b.unnamedRows,
  };
}

/** The replica's half. It says nothing about freshness: whoever answers from the copy judges it. */
export class RemoteZnsNames implements ZnsNameSource {
  #table: ZnsNameTable | null = null;
  #failing = false;

  constructor(private readonly deps: PrimaryLink & { log: (m: string) => void }) {}

  current(): ZnsNameTable | null {
    return this.#table;
  }

  async refresh(): Promise<void> {
    const fetchFn = this.deps.fetch ?? globalThis.fetch;
    try {
      const res = await fetchFn(`${this.deps.url}${ZNS_NAMES_PATH}`, {
        headers: { authorization: this.deps.authorization },
        signal: AbortSignal.timeout(this.deps.timeoutMs ?? 5_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const table = parseZnsNames(await readJsonCapped(res, MAX_BYTES));
      if (table === null) throw new Error("unrecognised name table");
      this.#table = table;
      if (this.#failing) this.deps.log("name table: the primary answers again");
      this.#failing = false;
    } catch (error) {
      // Logged once per outage; the copy ages out on its own.
      if (!this.#failing) {
        this.deps.log(`name table: could not read the primary — ${String(error)}`);
      }
      this.#failing = true;
    }
  }

  start(): () => void {
    void this.refresh();
    const timer = setInterval(() => void this.refresh(), POLL_MS);
    timer.unref();
    return () => clearInterval(timer);
  }
}
