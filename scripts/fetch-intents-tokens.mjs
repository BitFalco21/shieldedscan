/**
 * Refreshes src/data/crosschain/intents-tokens.generated.json from NEAR Intents' own token list.
 *
 *   node scripts/fetch-intents-tokens.mjs            # write, if the read is whole
 *   node scripts/fetch-intents-tokens.mjs --check    # fetch and diff, write nothing
 *
 * Run by hand when the venue lists new tokens. The output is committed: the parser names a
 * token only by an exact match on the venue's own asset id, the diff is reviewable, and the file
 * carries the day it was read. That day is stamped here and must never be edited by hand.
 *
 * The list is keyless (`GET /v0/tokens` on the 1Click API). Each `assetId` is the same string the
 * explorer API returns as `originAsset` / `destinationAsset` on a swap.
 *
 * Kept as the venue publishes it, symbol included: annotations such as `(OMNI)` or
 * `(DEPRECATED)` are stripped where the parser reads it (`intents-tokens.ts`), not here, so the
 * file stays a copy of the source.
 *
 * Whole or kept: a non-array body, any malformed row, a duplicate id, or fewer rows than the
 * floor fails without writing. Zero rows is never an empty registry.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const URL_TOKENS = process.env.INTENTS_TOKENS_URL ?? "https://1click.chaindefuser.com/v0/tokens";
const OUT = "src/data/crosschain/intents-tokens.generated.json";
/** Below this many tokens the endpoint changed shape or answered partially; refuse. */
const MIN_TOKENS = 100;

/** One row, checked field by field. Throws with the row so a refusal names its cause. */
export function parseToken(row) {
  const bad = (why) => new Error(`malformed token (${why}): ${JSON.stringify(row)}`);
  if (typeof row !== "object" || row === null) throw bad("not an object");
  const { assetId, blockchain, symbol, decimals, contractAddress, coingeckoId } = row;
  if (typeof assetId !== "string" || !/^[\x21-\x7e]{3,200}$/.test(assetId)) throw bad("assetId");
  if (typeof blockchain !== "string" || !/^[a-z0-9_-]{1,24}$/.test(blockchain)) {
    throw bad("blockchain");
  }
  if (typeof symbol !== "string" || symbol.length === 0 || symbol.length > 40) throw bad("symbol");
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw bad("decimals");
  return {
    assetId,
    symbol,
    chain: blockchain,
    decimals,
    contract:
      typeof contractAddress === "string" && contractAddress !== "" ? contractAddress : null,
    coingeckoId: typeof coingeckoId === "string" && coingeckoId !== "" ? coingeckoId : null,
  };
}

/** The whole list, or a throw. Sorted by id so a refresh diffs by what changed, not by order. */
export function parseTokenList(body) {
  if (!Array.isArray(body)) throw new Error("token list is not an array");
  if (body.length < MIN_TOKENS) {
    throw new Error(`token list has ${body.length} rows, below the floor of ${MIN_TOKENS}`);
  }
  const tokens = {};
  for (const row of body) {
    const t = parseToken(row);
    if (tokens[t.assetId] !== undefined) throw new Error(`duplicate assetId ${t.assetId}`);
    const { assetId, ...rest } = t;
    tokens[assetId] = rest;
  }
  return Object.fromEntries(Object.entries(tokens).sort(([a], [b]) => a.localeCompare(b)));
}

async function main() {
  const check = process.argv.includes("--check");
  const res = await fetch(URL_TOKENS, {
    headers: { "User-Agent": "shieldedscan token refresh (by hand; contact via shieldedscan.xyz)" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`${URL_TOKENS} answered HTTP ${res.status}`);
  const tokens = parseTokenList(await res.json());
  const next = {
    source: URL_TOKENS,
    readOn: new Date().toISOString().slice(0, 10),
    tokens,
  };

  const previous = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { tokens: {} };
  const before = new Set(Object.keys(previous.tokens ?? {}));
  const after = new Set(Object.keys(tokens));
  const added = [...after].filter((id) => !before.has(id));
  const removed = [...before].filter((id) => !after.has(id));
  console.log(`${after.size} tokens; +${added.length} new, -${removed.length} gone`);
  for (const id of added) console.log(`  + ${id} ${tokens[id].chain} ${tokens[id].symbol}`);
  // A token the venue stops listing keeps its swaps; dropping it from the file would turn their
  // labels back into placeholders on the next re-read. Kept, and said.
  for (const id of removed) {
    console.log(`  - ${id} (no longer listed; kept)`);
    next.tokens[id] = previous.tokens[id];
  }
  next.tokens = Object.fromEntries(
    Object.entries(next.tokens).sort(([a], [b]) => a.localeCompare(b)),
  );

  if (check) {
    console.log("--check: nothing written");
    return;
  }
  writeFileSync(OUT, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`wrote ${OUT}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(`refresh refused: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
