import {
  addressLabel,
  MINING_POOL_LABELS,
  MINING_POOLS,
  type ChainWindowBucket,
  type ChainWindowMeasure,
  DAY_MS,
  DAY_SECONDS,
  type FeeDistribution,
  freshShieldingPct,
  type IronwoodInflow,
  ironwoodSourceShares,
  isLockboxDisbursementOutput,
  lockboxCreditsZat,
  minerFeeShareZat,
  nu6MinerSubsidyZat,
  orchardDrainSeries,
  rankBuckets,
  scheduledSubsidyZat,
  utcDayFromSeconds,
  setupFreeShieldedZat,
  shieldedShareOfCirculatingPct,
  shieldedVsTransparentPct,
  utcDayFromMs,
  type SupplyBreakdown,
  type TransparentOutput,
} from "@/domain";
import {
  compareToZec,
  eligibleAssets,
  type MarketAsset,
  type MarketSnapshot,
} from "@/domain/market";
import {
  formatMultiple,
  formatSharePct,
  formatUsdCompact,
  formatUsdExact,
  formatZecAmount,
} from "@/lib/format";
import { formatMoneyCompact, formatMoneyExact, formatZatMoneyApprox } from "@/lib/money";
import { USD } from "../../fx-rates";
import { asRecord } from "./json";
import {
  CROSSCHAIN_WINDOW_MEANING,
  NO_USD_VALUATION_MEANING,
  PRICE_CHANGE_MEANING,
  SHIELDING_WINDOW_MEANING,
  USD_VALUATION_MEANING,
  valuationMeaning,
} from "./notes";
import type { Valuation } from "./types";

/**
 * Figures this site derives for a payload before the model reads it (totals, shares, valuations,
 * rankings), so the model quotes them instead of doing arithmetic.
 */

/**
 * The name this site prints beside an address, resolved the way the page resolves it.
 *
 * From the address, never from the wire: a derived value sent over the wire is a second copy of the
 * fact, and `/rich-list` looks the name up from `ADDRESS_LABELS` at render time, so doing the same
 * here keeps the agent and the page in agreement.
 *
 * The agent may name it because it is this site's curated, per-entry-sourced table, already printed
 * on the pages; refusing to repeat it would be a false claim about this site. What stays refused is
 * naming the party behind an address with no entry.
 *
 * No label states where it came from.
 */
export function labelFor(address: unknown): { label?: string } {
  if (typeof address !== "string") return {};
  const found = addressLabel(address);
  return found === null ? {} : { label: found.name };
}

/**
 * The mining pool whose payout address this is, as `/miners`, the block page and the address page
 * name it: only where the address is a block's payout or the subject of its own page, never beside
 * a payment in someone's transaction (`mining-pools.ts`). Keyed off the reviewed table, never off a
 * coinbase tag.
 */
export function miningPoolFor(address: unknown): {
  miningPool?: { id: string; name: string; basis: string };
} {
  if (typeof address !== "string") return {};
  const label = MINING_POOL_LABELS[address];
  if (label === undefined) return {};
  const pool = MINING_POOLS[label.miningPool];
  return { miningPool: { id: pool.id, name: pool.name, basis: label.basis } };
}

/** A block, or a page of blocks (`items`), each with `miningPool` where its payout is a pool's. */
export function withMinerMiningPools(payload: unknown): unknown {
  const withPool = (row: unknown) => {
    const r = asRecord(row);
    return r === null ? row : { ...r, ...miningPoolFor(r.minerAddress) };
  };
  const out = asRecord(payload);
  if (out === null) return payload;
  return Array.isArray(out.items) ? { ...out, items: out.items.map(withPool) } : withPool(out);
}

/** What a block's new ZEC was split into, or nothing for a block no lockbox stream pays from. */
function subsidyOf(block: Record<string, unknown>): {
  subsidy?: Record<string, number>;
  minerFeesZat?: number;
} {
  if (typeof block.height !== "number") return {};
  const height = block.height;
  const credits = lockboxCreditsZat(height);
  if (credits === null) return {};
  const payoutZat = (Array.isArray(block.fundingStreams) ? block.fundingStreams : [])
    .filter((o: TransparentOutput) => isLockboxDisbursementOutput(height, o))
    .reduce((sum: number, o: TransparentOutput) => sum + o.valueZat, 0);
  const newlyIssuedZat = scheduledSubsidyZat(height);
  const toMinerZat = nu6MinerSubsidyZat(height);
  const toLockboxesZat = credits.nu6Zat + credits.fdldfZat;
  const toFundingStreamsZat = newlyIssuedZat - toMinerZat - toLockboxesZat;
  // The miner's part of the fees, which is not the block's fee total since NU7. Given only where the
  // two parts make up the reward the block paid, so it is never a split the coinbase contradicts.
  const minerFeesZat =
    typeof block.totalFeeZat === "number"
      ? minerFeeShareZat("mainnet", height, block.totalFeeZat)
      : null;
  const reconciles = minerFeesZat !== null && toMinerZat + minerFeesZat === block.minerRewardZat;
  return {
    ...(reconciles ? { minerFeesZat } : {}),
    subsidy: {
      newlyIssuedZat,
      toMinerZat,
      ...(toFundingStreamsZat > 0 ? { toFundingStreamsZat } : {}),
      toNu6LockboxZat: credits.nu6Zat,
      ...(credits.fdldfZat > 0 ? { toFdldfLockboxZat: credits.fdldfZat } : {}),
      toLockboxesZat,
      ...(payoutZat > 0 ? { paidOutOfLockboxNotIssuedZat: payoutZat } : {}),
    },
  };
}

/**
 * A block, or a page of blocks (`items`), with the part of each subsidy the coinbase does not show.
 *
 * `blockRewardZat` is what the coinbase paid out. Since NU6 a share of each subsidy is credited to a
 * lockbox without an output, and since NU8 no funding stream is paid at all, so the payload alone
 * reads as "the miner kept the whole reward".
 */
export function withSubsidy(payload: unknown): unknown {
  const out = asRecord(payload);
  if (out === null) return payload;
  const rows = (Array.isArray(out.items) ? out.items : [out]).map((row: unknown) => {
    const r = asRecord(row);
    return r === null ? row : { ...r, ...subsidyOf(r) };
  });
  if (!rows.some((row) => asRecord(row)?.subsidy !== undefined)) return payload;
  return {
    ...(Array.isArray(out.items) ? { ...out, items: rows } : asRecord(rows[0])),
    subsidyNote:
      "blockRewardZat is only what the coinbase paid out, the miner's share of the fees included. Where a block carries `minerFeesZat`, its `minerRewardZat` is exactly `subsidy.toMinerZat` plus `minerFeesZat`, the miner's part of `totalFeeZat` (all of it before NU7, 40% from NU7, the rest going to the NSM), so never add `totalFeeZat` to the miner's issuance. Where a block has no `minerFeesZat` that split is not known: give the miner's reward whole and do not work the fees out from it. What `subsidy` sends to the lockboxes is new ZEC of the same block that no coinbase output shows: never call the miner's reward the whole block reward, and never read an empty fundingStreams as nothing having been set aside.",
  };
}

/**
 * The ranked page, reshaped into what this topic wants from it.
 *
 * `topAddresses` rather than the endpoint's `items`, because the model reads the key name as the
 * claim. Cursors are dropped: they are pagination and would invite a sentence about more pages.
 * Fields are picked rather than passed through to save tokens; balance gains its `…Zec` sibling
 * downstream.
 */
export function enrichRichListTop(payload: unknown, v: Valuation): unknown {
  if (typeof payload !== "object" || payload === null) return payload;
  const items = (payload as { items?: unknown }).items;
  if (!Array.isArray(items)) return payload;
  return {
    topAddresses: items.map((row) => {
      const r = row as Record<string, unknown>;
      return {
        rank: r.rank,
        address: r.address,
        ...labelFor(r.address),
        balanceZat: r.balanceZat,
        ...valueTextFor(r.balanceZat, v),
        // Null means not counted yet, never "none": an address holding a balance has been in at least one
        // transaction.
        txCount: r.txCount ?? null,
      };
    }),
  };
}

/** How many comparisons travel to the model. See `enrichMarket`. */
const MAX_MARKET_COMPARISONS = 25;

/**
 * The market snapshot, reshaped into the comparison `/compare` states, and nothing else.
 *
 * The raw payload is ~250 assets, most smaller than Zcash and so not answers to this facet's
 * question. Three rules:
 *
 *  - `eligibleAssets` and `compareToZec` are imported, never reimplemented: they decide what is
 *    comparable and anchor on the multiple, and a second copy would let the agent and the page
 *    disagree about a headline.
 *  - Every dollar and multiple arrives pre-formatted by the page's own formatters, so the string the
 *    agent quotes is character-for-character what `/compare` renders.
 *  - The list is capped and the true count (`comparableAssets`) travels with it: a silently
 *    truncated list looks complete.
 *
 * An empty list stays empty: "no asset is larger than Zcash" is a real answer, and the route 503s
 * when it has nothing to say. Hence this facet's `emptyIsAnAnswer`.
 */
export function enrichMarket(payload: unknown): unknown {
  if (typeof payload !== "object" || payload === null) return payload;
  const snapshot = payload as MarketSnapshot;
  const zec = snapshot.zec;
  if (typeof zec !== "object" || zec === null || !Number.isFinite(zec.marketCapUsd)) {
    return payload;
  }
  const asset = (a: MarketAsset) => ({
    id: a.id,
    symbol: a.symbol,
    name: a.name,
    marketCapUsd: a.marketCapUsd,
    marketCapUsdText: formatUsdCompact(a.marketCapUsd),
    priceUsd: a.priceUsd,
    priceUsdText: formatUsdExact(a.priceUsd),
    rank: a.rank,
  });
  const eligible = Array.isArray(snapshot.assets) ? eligibleAssets(snapshot) : [];
  const comparisons = eligible
    .slice(0, MAX_MARKET_COMPARISONS)
    .map((counterpart) => {
      const c = compareToZec(zec, counterpart);
      // Null only where the arithmetic has no answer; a row with no comparison invites the model to work
      // one out, so it is dropped.
      return c === null
        ? null
        : {
            ...asset(counterpart),
            multiple: c.multiple,
            multipleText: formatMultiple(c.multiple),
            impliedPriceUsd: c.impliedPriceUsd,
            impliedPriceUsdText: formatUsdExact(c.impliedPriceUsd),
          };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null);
  return {
    source: "CoinGecko",
    asOf: snapshot.asOf,
    zec: asset(zec),
    comparableAssets: eligible.length,
    comparisons,
    ...(eligible.length > comparisons.length
      ? {
          comparisonsWithheld: `The ${eligible.length} assets larger than Zcash are ordered by market cap, largest first, and only the first ${comparisons.length} are listed here. Say the list is the largest few, never that it is all of them.`,
        }
      : {}),
  };
}

/**
 * A quotable valuation string beside a zatoshi amount, or nothing at all.
 *
 * The caveat lives inside the string, so quoting it verbatim is correct and no paraphrase can drop
 * it. `≈` because a balance times a spot price is a valuation at one instant.
 *
 * The key is omitted when there is no price, never null or zero: a null reads as a figure the model
 * may report, and `$0.00` would state that the addresses hold nothing. The ZEC beside it stays
 * exact either way.
 */
function valueTextFor(zat: unknown, v: Valuation): { valueText?: string } {
  if (v.priceUsd === null || typeof zat !== "number" || !Number.isFinite(zat)) return {};
  return { valueText: formatZatMoneyApprox(zat, v.priceUsd, v.rate, v.currency) };
}

/**
 * The distribution, valued at the spot price, as /rich-list renders it: the transparent total, each
 * balance band, and each of the top-10/100/1,000 shares, so "what do the addresses above 100,000
 * ZEC hold in dollars" has a figure to quote.
 */
export function enrichRichListSummary(payload: unknown, v: Valuation): unknown {
  if (typeof payload !== "object" || payload === null) return payload;
  const p = payload as Record<string, unknown>;
  const withValue = (row: unknown): unknown => {
    if (typeof row !== "object" || row === null) return row;
    const r = row as Record<string, unknown>;
    return { ...r, ...valueTextFor(r.totalZat, v) };
  };
  return {
    ...p,
    ...valueTextFor(p.totalZat, v),
    ...(Array.isArray(p.bands) ? { bands: p.bands.map(withValue) } : {}),
    ...(Array.isArray(p.topShares) ? { topShares: p.topShares.map(withValue) } : {}),
  };
}

/**
 * The node geography without its two grids. The 1° cells draw the map on /network/map; to a model
 * they are tens of KB of coordinates that answer no question the country list does not.
 */
export function withoutGeographyCells(payload: unknown): unknown {
  if (typeof payload !== "object" || payload === null) return payload;
  const p = payload as { data?: Record<string, unknown> };
  if (typeof p.data !== "object" || p.data === null) return payload;
  const { cells: _cells, notAnswering, ...rest } = p.data;
  const silent =
    typeof notAnswering === "object" && notAnswering !== null
      ? { total: (notAnswering as { total?: unknown }).total }
      : notAnswering;
  return { ...p, data: { ...rest, notAnswering: silent } };
}

/**
 * The price and market cap in the reader's currency, plus the echo — or nothing at all for USD.
 *
 * Nothing on the dollar path: the existing keys already are dollars, and a duplicate beside
 * `priceUsd` would hand the model two names for one fact. On a non-dollar turn both are present and
 * `valuation.currency` says which one to quote.
 */
export function priceInCurrency(
  priceUsd: number | null,
  marketCapUsd: number | null,
  v: Valuation,
): Record<string, unknown> {
  if (v.currency === USD) return {};
  const code = v.currency.toUpperCase();
  return {
    priceInCurrency: priceUsd === null ? null : formatMoneyExact(priceUsd * v.rate, v.currency),
    marketCapInCurrency:
      marketCapUsd === null ? null : formatMoneyCompact(marketCapUsd * v.rate, v.currency),
    valuation: {
      currency: v.currency,
      usdToCurrencyRate: v.rate,
      meaning:
        `\`priceInCurrency\` and \`marketCapInCurrency\` are the USD figures above converted by this ` +
        `explorer at the most recent published USD→${code} reference rate. QUOTE THEM and never ` +
        `convert anything yourself. They are a conversion of a dollar price, not a price quoted ` +
        `on a ${code} market — say "about X at today's price and today's reference rate", never ` +
        `"ZEC trades at X on a ${code} exchange".`,
    },
  };
}

/**
 * Replace a window's `groups` with the top buckets for one measure.
 *
 * Ordering happens here, before `capSeries`, and that sequence is the feature. The route returns
 * every bucket in the window, and the display cap that trims a series to its 90 newest points runs
 * afterwards. Rank first and "the busiest day of 2019" is a fact about all 365 days; cap first and
 * it is a fact about whichever 90 came last.
 *
 * The buckets are read defensively rather than cast: this payload comes from an API that deploys
 * separately, so an unrecognised shape leaves the payload untouched and the base note still
 * describes it.
 */
export function withRanking(
  payload: unknown,
  measure: ChainWindowMeasure,
  order: "highest" | "lowest",
  top: number,
): unknown {
  const p = asRecord(payload);
  if (p === null) return payload;
  const groups = p.groups;
  if (!Array.isArray(groups)) return payload;
  const buckets = groups.filter(
    (g): g is ChainWindowBucket =>
      typeof g === "object" &&
      g !== null &&
      typeof (g as { timestamp?: unknown }).timestamp === "number",
  );
  if (buckets.length !== groups.length) return payload;

  const ranked = rankBuckets(buckets, measure, order, top);
  return {
    ...p,
    groups: ranked.ranked,
    ranking: {
      measure: ranked.measure,
      order: ranked.order,
      requested: top,
      returned: ranked.ranked.length,
      // The denominator a share of this ranking would need, which the note tells the model to state when
      // anything was dropped.
      considered: ranked.considered,
      unmeasured: ranked.unmeasured,
      groupsInWindow: groups.length,
      tiedAtTop: ranked.tiedAtTop,
    },
  };
}

/**
 * Replace the per-pool counts' machine-readable absence code with a sentence. A reason code is our
 * vocabulary, and a model will quote it to a reader verbatim ("came back null with reason
 * window-too-wide"). Handing over the finished words leaves no code to quote, which is better than a
 * rule telling it not to.
 */
export function withPoolCountReason(payload: unknown): unknown {
  const p = asRecord(payload);
  if (p === null) return payload;
  const code = p.poolTxCountsUnavailable;
  if (typeof code !== "string") return p;
  const said =
    code === "no-blocks"
      ? "this window covers no block at all, so there is nothing to count in it — a measurement, not a limit"
      : "this explorer's per-pool day totals have not finished building yet, so the count is unavailable right now rather than unknowable — say it is temporarily unavailable and do not offer a shorter period, because the period is not the problem";
  const { poolTxCountsUnavailable: _dropped, ...rest } = p;
  return { ...rest, poolTxCountsUnavailable: said };
}

/**
 * Transactions per second, per bucket: exact where it is exact, and absent where it is not.
 *
 * The model does no division, so the rate is computed here. A complete UTC day is exactly 86,400
 * seconds, so a rate over whole days is exact arithmetic on `daysCovered` and the transaction
 * counts the payload already carries.
 *
 * The current day is partial by construction, so a bucket that includes today gets `null` and a
 * reason, never a smaller number (`/analytics` likewise drops its last daily bucket). A rate we
 * cannot compute is unknown, not slower.
 *
 * `daysCovered` is the denominator rather than the calendar span because a day with no rollup row is
 * a gap, and dividing by days we have no data for would report a quiet chain as a slow one.
 */
export function withThroughput(payload: unknown, nowMs: number): unknown {
  const p = asRecord(payload);
  if (p === null) return payload;
  const todayStart = Date.parse(`${utcDayFromMs(nowMs)}T00:00:00Z`);

  const withRate = (bucket: unknown): unknown => {
    const b = asRecord(bucket);
    if (b === null) return bucket;
    const counts = ["transparentTxs", "mixedTxs", "shieldedTxs"].map((k) =>
      typeof b[k] === "number" ? (b[k] as number) : null,
    );
    const days = typeof b.daysCovered === "number" ? b.daysCovered : null;
    // The bucket's total, handed over so a "how many transactions" answer quotes it rather than
    // adding the three kinds in a calculator round. Same sum as the `transactions` ranking.
    const totalTxs = counts.some((c) => c === null)
      ? {}
      : { totalTxs: counts.reduce<number>((sum, c) => sum + (c ?? 0), 0) };
    if (counts.some((c) => c === null) || days === null || days <= 0) {
      return { ...b, ...totalTxs, transactionsPerSecond: null };
    }
    // A bucket is sound only if every day in it has finished. Its timestamp is its first day, so the
    // last day it covers is `timestamp + (days - 1)`.
    const ts = typeof b.timestamp === "number" ? b.timestamp * 1000 : null;
    const lastDayStart = ts === null ? null : ts + (days - 1) * DAY_MS;
    if (lastDayStart === null || lastDayStart >= todayStart) {
      return {
        ...b,
        ...totalTxs,
        transactionsPerSecond: null,
        transactionsPerSecondUnknown:
          "this period includes today, which is still in progress — a partial day divided by a whole one would understate the rate",
      };
    }
    const total = counts.reduce<number>((sum, c) => sum + (c ?? 0), 0);
    return {
      ...b,
      ...totalTxs,
      // Six decimals: with 75-second blocks the figure is small, and two decimals would print 0.04 for
      // every day of the chain's history.
      transactionsPerSecond: Number((total / (days * DAY_SECONDS)).toFixed(6)),
    };
  };

  return {
    ...p,
    ...(p.totals === undefined ? {} : { totals: withRate(p.totals) }),
    ...(Array.isArray(p.groups) ? { groups: p.groups.map(withRate) } : {}),
  };
}

/**
 * The shielded share of circulating supply, in /v1's `{pct, numerator, denominator}` shape.
 *
 * The denominator is the pools the payload marks `spendable`, as `/v1/supply/circulating`
 * publishes and `/shielded` measures against: the server decides which pools no transaction can
 * spend (the lockbox; Sprout from NU7), so this never restates that rule.
 *
 * Null, never zero, when the payload lacks what the division needs: a share of nothing is not 0%.
 */
function shieldedShareOfCirculating(p: Record<string, unknown>): unknown {
  const shielded = p.shieldedZat;
  if (typeof shielded !== "number" || !Array.isArray(p.pools)) return null;
  const pools = p.pools.filter(
    (pool): pool is Record<string, unknown> => typeof pool === "object" && pool !== null,
  );
  // Every pool must state both terms, or the sum would quietly drop one.
  if (pools.some((x) => typeof x.balanceZat !== "number" || typeof x.spendable !== "boolean")) {
    return null;
  }
  const circulating = pools
    .filter((x) => x.spendable === true)
    .reduce((sum, x) => sum + (x.balanceZat as number), 0);
  const pct = shieldedShareOfCirculatingPct(shielded, circulating);
  if (pct === null) return null;
  return {
    pct: Number(pct.toFixed(2)),
    numerator: shielded,
    denominator: circulating,
    denominatorMeaning:
      "circulating supply: the pools a transaction can spend from — never the NU6 lockbox, not Sprout from NU7, and not ZEC removed into the NSM balance",
  };
}

/** ZEC in the shielded pools that needed no trusted setup, out of all shielded ZEC, as /fact-check. */
function setupFreeShareOfShielded(p: Record<string, unknown>): unknown {
  const shielded = p.shieldedZat;
  if (typeof shielded !== "number" || shielded <= 0 || !Array.isArray(p.pools)) return null;
  const pools = p.pools.map(asRecord);
  if (pools.some((x) => typeof x?.pool !== "string" || typeof x.balanceZat !== "number"))
    return null;
  const setupFree = setupFreeShieldedZat({ pools } as unknown as SupplyBreakdown);
  return {
    pct: Number(((setupFree / shielded) * 100).toFixed(2)),
    numerator: setupFree,
    numeratorZec: formatZecAmount(setupFree),
    denominator: shielded,
    denominatorZec: formatZecAmount(shielded),
    meaning: "shielded ZEC in pools whose proofs need no trusted setup, out of all shielded ZEC",
  };
}

/**
 * A valuation beside every published pool balance, and beside nothing else.
 *
 * The model may not multiply a balance by a price, and a question left unanswerable gets reasoned
 * around (or answered by denying the balance is public). So the figure is computed here and handed
 * over as a string to quote.
 *
 * The gate is the path, not the shape: a USD figure may sit only beside a genuinely public ZEC
 * amount. A pool total qualifies; an individual shielded amount never can. Keying this to
 * `/v1/supply` means no transaction or address payload can acquire a dollar figure by resembling
 * one, which a duck-typed check on `pools` could not promise.
 */
export function withPoolValues(payload: unknown, v: Valuation): unknown {
  const p = asRecord(payload);
  if (p === null) return payload;
  if (!Array.isArray(p.pools)) return payload;
  const pools = p.pools.map((pool) => {
    const row = asRecord(pool);
    if (row === null) return pool;
    return { ...row, balanceValue: moneyValueOf(row.balanceZat, v) };
  });
  return {
    ...p,
    pools,
    shieldedValue: moneyValueOf(p.shieldedZat, v),
    // The headline on /shielded, computed here because the model may not divide. Shipped with both terms
    // in /v1's percentage shape, so it can be checked rather than taken on trust.
    shieldedShareOfCirculating: shieldedShareOfCirculating(p),
    setupFreeShareOfShielded: setupFreeShareOfShielded(p),
    // Emitted whether or not it holds a figure: a missing key and an explicit null read alike to a reader
    // but behave differently under a spread, and the reason for the null stops it being reported as zero.
    // `currency` is echoed rather than assumed: an older deployment would ignore an unknown currency and
    // value everything in dollars under a euro question, and the echo makes that visible.
    valuation:
      v.priceUsd === null
        ? {
            priceUsd: null,
            currency: v.currency,
            unknowns: { priceUsd: "unmeasured" },
            meaning: NO_USD_VALUATION_MEANING,
          }
        : {
            priceUsd: v.priceUsd,
            currency: v.currency,
            ...(v.currency === USD ? {} : { usdToCurrencyRate: v.rate }),
            meaning: v.currency === USD ? USD_VALUATION_MEANING : valuationMeaning(v.currency),
          },
  };
}

/** A zatoshi balance in the turn's currency, or null when either term is absent. Never a zero. */
function moneyValueOf(zat: unknown, v: Valuation): string | null {
  if (v.priceUsd === null) return null;
  if (typeof zat !== "number" || !Number.isFinite(zat)) return null;
  return formatZatMoneyApprox(zat, v.priceUsd, v.rate, v.currency);
}

/**
 * The pool-usage payload with its per-period points removed, for a question about the period
 * as a whole: the totals answer it, and the points would be the bulk of the payload.
 */
export function withoutPoints(payload: unknown): unknown {
  if (typeof payload !== "object" || payload === null) return payload;
  const p = payload as { data?: Record<string, unknown> };
  if (typeof p.data !== "object" || p.data === null) return payload;
  const { points: _points, ...rest } = p.data;
  return { ...p, data: rest };
}

/**
 * Trailing-window totals over a daily series, computed here so the model is handed a figure to quote
 * instead of summing a column (which it may not do, and which it will otherwise do out loud as the
 * answer).
 *
 * Which topics get them is a per-series judgement:
 *
 *  - `crosschain-volume` and `shielding-flow` are flow series: a day's value happened during that
 *    day, so days add up. Both get windows.
 *  - `transaction-costs` does not. Medians and quartiles do not aggregate: a seven-day median is no
 *    function of seven daily medians. Its sample size already arrives as a total over its own
 *    `windowDays`.
 *  - `ironwood-inflow` does not. Its series is a balance, a level, so summing its points means
 *    nothing; its attribution terms are already all-time totals. (Its windowed `migrations` are a
 *    flow counted in SQL by the route, never a sum of the balance series.)
 */
const TRAILING_WINDOW_DAYS = [7, 30] as const;

interface WindowSpec<F extends string> {
  readonly meaning: string;
  /** Fields summed over each window. Each must be a finite number on every point. */
  readonly fields: readonly F[];
  /** Figures derived from the sums: a subtraction the model may not do. */
  readonly derive?: (sums: Record<F, number>) => Record<string, number>;
}

/**
 * Sum `spec.fields` over each trailing window of a daily series.
 *
 * Returns null when there is nothing to sum, or when any point carries a non-numeric value for a
 * summed field: a sum that silently skipped a null would understate the answer invisibly. These
 * rollups are NOT NULL by construction, so that branch is a guard, and the safe direction is no total.
 */
function trailingTotals<F extends string>(
  points: readonly unknown[],
  spec: WindowSpec<F>,
): Record<string, unknown> | null {
  const rows: { timestamp: number; values: Record<F, number> }[] = [];
  for (const point of points) {
    const row = asRecord(point);
    if (row === null) return null;
    const timestamp = row.timestamp;
    if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) return null;
    const values = {} as Record<F, number>;
    for (const field of spec.fields) {
      const value = row[field];
      if (typeof value !== "number" || !Number.isFinite(value)) return null;
      values[field] = value;
    }
    rows.push({ timestamp, values });
  }
  if (rows.length === 0) return null;

  // The series' own newest point, never `Date.now()`: a clock-anchored cutoff makes the same question
  // select different days at different instants, here a silently wrong total.
  const newest = Math.max(...rows.map((r) => r.timestamp));
  const out: Record<string, unknown> = { meaning: spec.meaning };
  for (const days of TRAILING_WINDOW_DAYS) {
    const window = rows.filter((r) => r.timestamp > newest - days * DAY_SECONDS);
    if (window.length === 0) continue;
    const sums = {} as Record<F, number>;
    for (const field of spec.fields) {
      sums[field] = window.reduce<number>((total, r) => total + r.values[field], 0);
    }
    out[`last${days}Days`] = {
      days,
      daysCovered: window.length,
      fromTimestamp: Math.min(...window.map((r) => r.timestamp)),
      toTimestamp: newest,
      ...sums,
      ...(spec.derive?.(sums) ?? {}),
    };
  }
  return out;
}

/** Gross shielding both ways, plus the net, which is a subtraction, so it is computed here. */
export function enrichShieldingFlow(payload: unknown): unknown {
  if (!Array.isArray(payload)) return payload;
  const totals = trailingTotals(payload, {
    meaning: SHIELDING_WINDOW_MEANING,
    fields: ["shieldedZat", "unshieldedZat"],
    derive: (sums) => ({ netZat: sums.shieldedZat - sums.unshieldedZat }),
  });
  // The bare array is wrapped here, under the key `insightJson` would have used, so the totals sit
  // beside the points they came from.
  return totals === null ? payload : { series: payload, trailingTotals: totals };
}

/**
 * The change across a window of daily closes: the one figure "how has the price moved since last
 * week" needs, and the one the model may not work out (a subtraction and a division).
 *
 * A day with no close is a gap, not a zero and not the previous day carried forward. Rows without a
 * finite `usd` are skipped from the window's endpoints rather than interpolated, and `daysCovered`
 * states how many days the figure rests on, so a window with holes cannot pass as continuous.
 *
 * No figure when the window holds fewer than two closes, or when the opening close is zero: a
 * percentage against a zero denominator is not a change.
 */
export function enrichPrices(payload: unknown): unknown {
  const p = asRecord(payload);
  if (p === null) return payload;
  if (!Array.isArray(p.items)) return payload;

  const closes: { day: string; usd: number; source: string }[] = [];
  for (const item of p.items) {
    const row = asRecord(item);
    if (row === null) return payload;
    if (typeof row.day !== "string" || typeof row.source !== "string") return payload;
    if (typeof row.usd !== "number" || !Number.isFinite(row.usd)) continue;
    closes.push({ day: row.day, usd: row.usd, source: row.source });
  }
  // Rows arrive oldest-first, which is what makes these the two ends of the window.
  const first = closes[0];
  const last = closes.at(-1);
  if (first === undefined || last === undefined || first === last || first.usd === 0) {
    return payload;
  }

  const changeUsd = last.usd - first.usd;
  const changePct = (changeUsd / first.usd) * 100;
  return {
    ...p,
    change: {
      fromDay: first.day,
      fromUsd: first.usd,
      toDay: last.day,
      toUsd: last.usd,
      daysCovered: closes.length,
      changeUsd,
      changeUsdText: signed(formatUsdExact(Math.abs(changeUsd)), changeUsd),
      changePct,
      changePctText: signed(`${Math.abs(changePct).toFixed(1)}%`, changePct),
      // Every aggregator in the window, in order of appearance. Averaging them is forbidden by the note;
      // knowing there are two lets the answer say so.
      sources: [...new Set(closes.map((c) => c.source))],
      meaning: PRICE_CHANGE_MEANING,
    },
  };
}

/** A magnitude with its direction, in ASCII: the model quotes this string verbatim. */
const signed = (text: string, value: number): string => `${value < 0 ? "-" : "+"}${text}`;

/** Transfer counts as well as amounts, so the model never adds counts by hand. */
export function enrichCrosschainVolume(payload: unknown): unknown {
  const p = asRecord(payload);
  if (p === null) return payload;
  if (!Array.isArray(p.daily)) return payload;
  const totals = trailingTotals(p.daily, {
    meaning: CROSSCHAIN_WINDOW_MEANING,
    // Dollars are summed over the window like the counts, and `usdCoveredTransfers` rides along so a
    // partly priced total can be labelled a floor.
    fields: [
      "transfers",
      "inTransfers",
      "outTransfers",
      "inZat",
      "outZat",
      "inUsdAtSwap",
      "outUsdAtSwap",
      "inUsdCoveredTransfers",
      "outUsdCoveredTransfers",
    ],
  });
  return totals === null ? payload : { ...p, trailingTotals: totals };
}

/**
 * A percentage in the shape /v1 publishes its own: the figure and both terms it came from.
 *
 * The model may not divide, so the two headline shares this site publishes would otherwise be
 * unanswerable. They are computed by the site's own domain functions, so the agent cannot disagree
 * with the page it cites, and each carries its denominator because a percentage without one is a
 * claim rather than a measurement.
 */
interface SharePct {
  pct: number;
  numeratorZat: number;
  denominatorZat: number;
  meaning: string;
}

/** The share of Ironwood's balance that is new shielding rather than relocated value. */
/**
 * Orchard emptying into Ironwood, summarised: the share is computed here against its stated base,
 * so "what share of Orchard has migrated" needs no division, and the daily rows are cut to the last
 * week, which is all a turn needs (the whole series is on /charts/orchard-migration).
 */
function orchardMigrationSummary(inflow: IronwoodInflow) {
  const drain = inflow.orchardDrain;
  if (!drain) return null;
  const points = orchardDrainSeries(drain);
  const last = points.at(-1);
  if (last === undefined) return null;
  const base = drain.baseOrchardZat;
  return {
    asOfDay: utcDayFromSeconds(last.timestamp),
    asOfHeight: last.closeHeight,
    orchardBeforeActivationZat: base,
    orchardBeforeActivationHeight: drain.baseHeight,
    migratedFromOrchardZat: last.cumulativeZat,
    migratedFromOrchardZec: formatZecAmount(last.cumulativeZat),
    orchardRemainingZat: last.orchardZat,
    orchardRemainingZec: last.orchardZat === null ? null : formatZecAmount(last.orchardZat),
    migratedFromSeveralPoolsZat: last.cumulativeMultiSourceZat,
    shareMigratedText:
      last.sharePct === null || base === null
        ? null
        : `${formatSharePct(last.sharePct)} of Orchard's ${formatZecAmount(base)} ZEC at block ${drain.baseHeight}, the block before NU6.3 activated, had migrated to Ironwood by the close of ${utcDayFromSeconds(last.timestamp)}`,
    lastDays: points.slice(-7).map((p) => ({
      day: utcDayFromSeconds(p.timestamp),
      migratedThatDayZec: formatZecAmount(p.migratedZat),
      orchardRemainingZec: p.orchardZat === null ? null : formatZecAmount(p.orchardZat),
    })),
  };
}

export function enrichIronwood(payload: unknown): unknown {
  const inflow = asIronwoodInflow(payload);
  if (inflow === null) return payload;
  const orchard = orchardMigrationSummary(inflow);
  // The raw daily rows are replaced by the summary: a turn needs the share, not every day.
  const { orchardDrain: _drain, ...rest } = payload as Record<string, unknown>;
  void _drain;
  const base = orchard === null ? rest : { ...rest, orchardMigration: orchard };
  const pct = freshShieldingPct(inflow);
  if (pct === null) return base;
  const share: SharePct = {
    pct,
    numeratorZat: inflow.netFromTransparentZat,
    denominatorZat: inflow.balanceZat,
    meaning:
      "percent of the pool's current balance that was shielded from transparent rather than migrated from another shielded pool. Quote this figure; do not derive one.",
  };
  /**
   * Every source term's share, not just the transparent one. Supplying one share and not the others
   * would make "what ratio of ZEC moved from Orchard to Ironwood?" unanswerable, since the model may
   * not divide `netFromOrchardZat` by `balanceZat` itself.
   */
  const sources = ironwoodSourceShares(inflow);
  return {
    ...base,
    freshShieldingShare: share,
    ...(sources === null
      ? {}
      : {
          sourceShares: {
            denominatorZat: inflow.balanceZat,
            shares: sources.map((s) => ({
              source: s.source,
              zat: s.zat,
              zec: formatZecAmount(s.zat),
              pct: s.pct,
            })),
            meaning:
              "each source term as a percent of the pool's CURRENT balance, computed here. " +
              "'orchard' is the turnstile migration the pool was built for; 'transparent' is " +
              "fresh shielding rather than a migration; 'mined' is ZIP-213 shielded coinbase, " +
              "value that existed nowhere before. Quote a pct; never divide one figure by " +
              "another yourself, and never split a term between pools — nothing here is " +
              "apportioned. A negative pct means that pool took back more than it released.",
          },
        }),
  };
}

/** The headline of "does privacy cost more": the shielded median as a share of transparent. */
export function enrichFees(payload: unknown): unknown {
  const dist = asFeeDistribution(payload);
  if (dist === null) return payload;
  const pct = shieldedVsTransparentPct(dist);
  if (pct === null) return payload;
  const shielded = dist.recent.find((s) => s.kind === "shielded")!;
  const transparent = dist.recent.find((s) => s.kind === "transparent")!;
  const share: SharePct = {
    pct,
    numeratorZat: shielded.medianZat,
    denominatorZat: transparent.medianZat,
    meaning: `percent — the shielded median fee as a share of the transparent one, over the trailing window. Sample sizes: ${shielded.txs} shielded and ${transparent.txs} transparent transactions. Quote this figure; do not derive one.`,
  };
  return { ...(payload as Record<string, unknown>), shieldedVsTransparentShare: share };
}

const numeric = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  keys.every((key) => typeof value[key] === "number" && Number.isFinite(value[key]));

/**
 * Narrow a served payload back to its domain type before handing it to a domain function.
 *
 * The payload crossed an in-process HTTP boundary as JSON text, so the type is gone and a guard
 * restores it (the `isBlock`/`isTransaction` pattern of the Next adapter). A shape change returns
 * null and the derived figure simply does not appear; `tools.test.ts` asserts it does appear for the
 * fixture payload, so a shape change fails a test rather than passing silently.
 */
function asIronwoodInflow(payload: unknown): IronwoodInflow | null {
  const p = asRecord(payload);
  if (p === null) return null;
  const ok =
    numeric(p, [
      "activationHeight",
      "balanceZat",
      "netFromOrchardZat",
      "netFromSaplingZat",
      "netFromSproutZat",
      "netFromTransparentZat",
      "fromTransparentTxCount",
      "minedZat",
      "feesPaidZat",
    ]) && Array.isArray(p.balance);
  return ok ? (p as unknown as IronwoodInflow) : null;
}

function asFeeDistribution(payload: unknown): FeeDistribution | null {
  const p = asRecord(payload);
  if (p === null) return null;
  if (typeof p.windowDays !== "number" || !Array.isArray(p.recent) || !Array.isArray(p.monthly)) {
    return null;
  }
  const statsOk = p.recent.every(
    (row) =>
      typeof row === "object" &&
      row !== null &&
      typeof (row as Record<string, unknown>).kind === "string" &&
      numeric(row as Record<string, unknown>, ["medianZat", "avgZat", "p25Zat", "p75Zat", "txs"]),
  );
  return statsOk ? (p as unknown as FeeDistribution) : null;
}

/**
 * A cross-chain total narrowed to one direction, without the other side.
 *
 * `/v1/crosschain/aggregate` keeps both sides on every row, so a filtered-out direction arrives as
 * zeros. Beside a note saying zero is a measurement, the model reported those zeros as "no ZEC
 * left for Bitcoin that month" when 1,587 transfers had. Dropping the side answers nothing it was
 * not asked, which no wording of the note could guarantee.
 */
export function withoutDirection(payload: unknown, dropped: "in" | "out"): unknown {
  const p = asRecord(payload);
  const data = asRecord(p?.data);
  if (p === null || data === null) return payload;
  const without = (row: unknown): unknown => {
    const r = asRecord(row);
    if (r === null) return row;
    const { [dropped]: _filtered, ...kept } = r;
    return kept;
  };
  return {
    ...p,
    data: {
      ...data,
      totals: without(data.totals),
      ...(Array.isArray(data.groups) ? { groups: data.groups.map(without) } : {}),
    },
  };
}

/**
 * A payload without its `basis` paragraph: the note above it carries the same reading rules in the
 * agent's own words, and the paragraph would be read twice per turn for nothing.
 */
export function withoutBasis(payload: unknown): unknown {
  if (typeof payload !== "object" || payload === null || !("basis" in payload)) return payload;
  const { basis: _basis, ...rest } = payload as Record<string, unknown>;
  return rest;
}

/**
 * A period's pools-to-51% figure as percentages of its blocks, computed here so the model quotes
 * them rather than dividing. `pools` stays null when the reviewed pools fell short; `reviewedPct`
 * is then what they mined.
 */
function compactMajority(raw: unknown, blocks: unknown): unknown {
  const m = asRecord(raw);
  if (m === null || typeof blocks !== "number" || blocks <= 0) return null;
  const pct = (v: unknown) =>
    typeof v === "number" ? Math.round((10_000 * v) / blocks) / 100 : null;
  return {
    pools: m.pools ?? null,
    poolsPct: pct(m.poolsBlocks),
    top1Pct: pct(m.top1Blocks),
    top3Pct: pct(m.top3Blocks),
    reviewedPct: pct(m.reviewedBlocks),
    notReviewedPct: typeof m.reviewedBlocks === "number" ? pct(blocks - m.reviewedBlocks) : null,
  };
}

/**
 * The per-pool series, compacted for the model: each period's blocks and every group's blocks and
 * share percentage, its reward and fees dropped (the window view carries a pool's reward), and the
 * periods lifted to the top level so a long daily series is windowed with its true length beside
 * it. Four nested objects per cell, a year of days, read twice per turn, otherwise.
 *
 * `months` keeps only those asked for, before the series is windowed to its newest periods, so a
 * month of any year can be read.
 */
export function compactMiningSeries(
  payload: unknown,
  months: { from: string | null; to: string | null } | null = null,
): unknown {
  const body = asRecord(payload);
  const data = asRecord(body?.data);
  if (body === null || data === null || !Array.isArray(data.periods)) return payload;
  const asked = data.periods.filter((raw: unknown) => {
    const month = String(asRecord(raw)?.period).slice(0, 7);
    return months === null || ((months.from ?? "") <= month && month < (months.to ?? "9999"));
  });
  // The names listed are of the pools that mined in those months, or a young pool reads as an old one.
  const present = new Set(
    asked.flatMap((raw: unknown) => {
      const groups = asRecord(raw)?.groups;
      return Array.isArray(groups) ? groups.map((cell: unknown) => asRecord(cell)?.group) : [];
    }),
  );
  const mined = (group: unknown) => present.has(asRecord(group)?.id);
  return {
    query: body.query,
    coverage: body.coverage,
    interval: data.interval,
    ...(months === null
      ? { fromDay: data.fromDay, toDay: data.toDay }
      : { monthsAsked: { from: months.from, toExclusive: months.to } }),
    ...(asked.length === 0 ? { noPeriods: "none of the months asked for is in this index" } : {}),
    groups:
      months === null || !Array.isArray(data.groups) ? data.groups : data.groups.filter(mined),
    periods: asked.map((raw: unknown) => {
      const p = asRecord(raw) ?? {};
      return {
        period: p.period,
        partial: p.partial,
        blocks: p.blocks,
        groups: (Array.isArray(p.groups) ? p.groups : []).map((cell: unknown) => {
          const c = asRecord(cell) ?? {};
          const share = asRecord(c.share);
          return { group: c.group, blocks: c.blocks, sharePct: share?.pct ?? null };
        }),
        majority: compactMajority(p.majority, p.blocks),
      };
    }),
  };
}

/**
 * The coin-age payload as the model reads it. Served whole it is ~390 KB for all of history (nine
 * bands a point, each with zatoshis, a decimal, an output count and a share's three terms), read
 * twice a turn, and `capSeries` cannot window it because the month-ends sit under `data`. Each point
 * keeps its total and, keyed by band, the band's ZEC and its share of that total; the month-ends move
 * to the top level, where `capSeries` windows them to the newest with the true count beside them.
 */
export function compactCoinAge(payload: unknown): unknown {
  const body = asRecord(payload);
  const data = asRecord(body?.data);
  if (body === null || data === null || !Array.isArray(data.monthEnds)) return payload;
  const zatOf = (v: unknown) => {
    const zat = asRecord(v)?.zat;
    return typeof zat === "number" ? formatZecAmount(zat) : null;
  };
  const point = (raw: unknown) => {
    const p = asRecord(raw) ?? {};
    const bands = (Array.isArray(p.bands) ? p.bands : []).map((b: unknown) => asRecord(b) ?? {});
    return {
      asOf: p.asOf,
      height: p.height,
      totalZec: zatOf(p.total),
      valueZec: Object.fromEntries(bands.map((b) => [b.key, zatOf(b.value)])),
      sharePct: Object.fromEntries(bands.map((b) => [b.key, asRecord(b.share)?.pct ?? null])),
    };
  };
  return {
    query: body.query,
    coverage: body.coverage,
    unknowns: body.unknowns,
    bands: data.bands,
    latest: data.latest === null || data.latest === undefined ? null : point(data.latest),
    monthEnds: data.monthEnds.map(point),
  };
}

/**
 * The old-coins-spent payload as the model reads it: each period's total and, keyed by band, its
 * ZEC, with the output counts dropped (a model would quote them as people). `points` go when the
 * call asked for no grouping.
 */
/**
 * The largest and smallest period over EVERY point, computed before the series is windowed to its
 * newest points, so "which month" is answered from all of them and never picked by eye from a
 * partial list. A tie at the top is said, never broken.
 */
function extremes(points: unknown[]) {
  const rows = points
    .map((raw) => asRecord(raw) ?? {})
    .map((p) => ({ periodStart: p.periodStart, zat: asRecord(p.value)?.zat }))
    .filter((p): p is { periodStart: unknown; zat: number } => typeof p.zat === "number");
  if (rows.length === 0) return {};
  const max = Math.max(...rows.map((r) => r.zat));
  const min = Math.min(...rows.map((r) => r.zat));
  const at = (zat: number) => rows.filter((r) => r.zat === zat);
  return {
    largestPeriod: {
      periodStart: at(max)[0]!.periodStart,
      totalZec: formatZecAmount(max),
      tiedAtTop: at(max).length,
    },
    smallestPeriod: {
      periodStart: at(min)[0]!.periodStart,
      totalZec: formatZecAmount(min),
      tiedAtBottom: at(min).length,
    },
    periodsCompared: rows.length,
  };
}

export function compactCoinAgeSpent(keepPoints: boolean) {
  return (payload: unknown): unknown => {
    const body = asRecord(payload);
    const data = asRecord(body?.data);
    if (body === null || data === null) return payload;
    const zecOf = (v: unknown) => {
      const zat = asRecord(v)?.zat;
      return typeof zat === "number" ? formatZecAmount(zat) : null;
    };
    const sums = (raw: unknown) => {
      const p = asRecord(raw);
      if (p === null) return null;
      const bands = (Array.isArray(p.bands) ? p.bands : []).map((b: unknown) => asRecord(b) ?? {});
      return {
        totalZec: zecOf(p.value),
        valueZec: Object.fromEntries(bands.map((b) => [b.key, zecOf(b.value)])),
      };
    };
    const old = asRecord(data.unspentOverOneYear);
    return {
      query: body.query,
      coverage: body.coverage,
      unknowns: body.unknowns,
      bands: data.bands,
      counted: data.counted,
      totals: sums(data.totals),
      unspentOverOneYear:
        old === null
          ? null
          : {
              asOf: old.asOf,
              height: old.height,
              totalZec: zecOf(old.value),
              sharePct: asRecord(old.share)?.pct ?? null,
              ofUnspentTransparentZec: (() => {
                const d = asRecord(old.share)?.denominator;
                return typeof d === "number" ? formatZecAmount(d) : null;
              })(),
              valueZec: Object.fromEntries(
                (Array.isArray(old.bands) ? old.bands : []).map((b: unknown) => {
                  const r = asRecord(b) ?? {};
                  return [r.key, zecOf(r.value)];
                }),
              ),
            },
      ...(keepPoints && Array.isArray(data.points) ? extremes(data.points) : {}),
      ...(keepPoints && Array.isArray(data.points)
        ? {
            points: data.points.map((raw: unknown) => {
              const p = asRecord(raw) ?? {};
              return {
                periodStart: p.periodStart,
                ...(p.from === undefined ? {} : { from: p.from }),
                ...(p.through === undefined ? {} : { through: p.through }),
                ...sums(p),
              };
            }),
          }
        : {}),
    };
  };
}

/**
 * The first day of the period before the one holding `day`: the baseline a pool-balance series
 * needs so its first asked period carries a change too.
 */
export function priorPeriodStart(day: string, interval: "day" | "month"): string {
  const t = Date.parse(`${day}T00:00:00Z`);
  if (interval === "day") return utcDayFromMs(t - DAY_MS);
  const d = new Date(t);
  return utcDayFromMs(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));
}

/**
 * Each pool-balance point's change from the point before it, per pool and in total, so "how did the
 * balance change month by month" is quoted rather than subtracted in calculator rounds. A balance
 * is a level, so the difference of two closes is exact; it is still NET, as the note says.
 *
 * A point dated before `askedFrom` is the period before the window, fetched only to give the first
 * asked period its change: it is marked, so it is never reported as part of the window.
 */
export function withPoolBalanceChanges(
  payload: unknown,
  askedFrom: string | null,
  interval: "day" | "month",
): unknown {
  const body = asRecord(payload);
  const p = asRecord(body?.data);
  if (body === null || p === null || !Array.isArray(p.points)) return payload;
  const zatOf = (v: unknown): number | null => {
    const r = asRecord(v);
    return r !== null && typeof r.zat === "number" ? r.zat : null;
  };
  const askedStart =
    askedFrom === null ? null : interval === "month" ? `${askedFrom.slice(0, 7)}-01` : askedFrom;
  const points = p.points.map((point, i, all) => {
    const cur = asRecord(point);
    if (cur === null) return point;
    // Only a point dated before the asked period is the baseline: where the series starts at or
    // after `askedFrom` (a window reaching back to launch), its first point is part of the answer.
    const marked =
      askedStart !== null && typeof cur.periodStart === "string" && cur.periodStart < askedStart
        ? { baselineOnly: true }
        : {};
    const prev = i > 0 ? asRecord(all[i - 1]) : null;
    if (prev === null) return { ...cur, ...marked };
    const curPools = asRecord(cur.pools) ?? {};
    const prevPools = asRecord(prev.pools) ?? {};
    const pools: Record<string, { changeZat: number } | null> = {};
    for (const name of Object.keys(curPools)) {
      const a = zatOf(curPools[name]);
      const b = zatOf(prevPools[name]);
      pools[name] = a === null || b === null ? null : { changeZat: a - b };
    }
    const t = zatOf(cur.totalShielded);
    const u = zatOf(prev.totalShielded);
    return {
      ...cur,
      ...marked,
      changeFromPrevious: {
        pools,
        totalShielded: t === null || u === null ? null : { changeZat: t - u },
      },
    };
  });
  return { ...body, data: { ...p, points } };
}

/**
 * The block-arrival payload, sized for the model: the basis and display names dropped (the note
 * carries both), and past a week each day keeps only its every-block row, since a month of every
 * pool per day is thousands of cells and the window's own per-pool figures answer the period.
 */
export function compactBlockArrival(payload: unknown): unknown {
  const body = withoutBasis(payload);
  if (typeof body !== "object" || body === null) return body;
  const b = body as { query?: { window?: unknown }; data?: Record<string, unknown> };
  const data = b.data;
  if (typeof data !== "object" || data === null) return body;
  const strip = (g: unknown) => {
    if (typeof g !== "object" || g === null) return g;
    const { name: _name, ...rest } = g as Record<string, unknown>;
    return rest;
  };
  const allOnly = b.query?.window !== "7d";
  const window = data.window as { groups?: unknown[] } | null | undefined;
  const days = Array.isArray(data.days) ? (data.days as { groups?: unknown[] }[]) : [];
  return {
    ...body,
    data: {
      ...data,
      window: window ? { ...window, groups: (window.groups ?? []).map(strip) } : window,
      days: days.map((d) => ({
        ...d,
        groups: (d.groups ?? [])
          .filter((g) => !allOnly || (g as { group?: unknown }).group === "all")
          .map(strip),
      })),
    },
  };
}

/** How many of the newest days the 'node-history' facet hands the model, beside the first. */
const NODE_HISTORY_RECENT_DAYS = 30;
/**
 * The country record's newest days: shorter, because a day lists every country holding three or
 * more nodes, ~1.4 KB of the model's payload against a hosting day's few networks. Thirty days
 * were ~43 KB on every node-history read.
 */
const COUNTRY_HISTORY_RECENT_DAYS = 14;

/** The bars of `/wallet-servers`: a state for each hour and server, which the week's counts sum up. */
export function withoutDayStates(payload: unknown): unknown {
  if (typeof payload !== "object" || payload === null) return payload;
  const p = payload as { data?: { servers?: unknown } };
  if (typeof p.data !== "object" || p.data === null || !Array.isArray(p.data.servers))
    return payload;
  const servers = p.data.servers.map((s: unknown) =>
    typeof s === "object" && s !== null ? { ...s, last24h: undefined } : s,
  );
  return { ...p, data: { ...p.data, servers, last24hChecks: undefined } };
}

/**
 * The node history, sized for the model: each record's first recorded day (so "since recording
 * began" stays answerable) and its newest days, with the basis and coverage notes the note
 * already carries.
 */
export function recentNodeHistory(payload: unknown): unknown {
  if (typeof payload !== "object" || payload === null) return payload;
  const p = payload as { data?: Record<string, unknown> };
  if (typeof p.data !== "object" || p.data === null) return payload;
  const trim = (record: unknown, recent = NODE_HISTORY_RECENT_DAYS) => {
    if (typeof record !== "object" || record === null) return record;
    const r = record as { days?: unknown[] };
    if (!Array.isArray(r.days) || r.days.length <= recent + 1) return record;
    return { ...r, days: [r.days[0], ...r.days.slice(-recent)] };
  };
  return {
    ...p,
    data: {
      ...p.data,
      software: trim(p.data.software),
      hosting: trim(p.data.hosting),
      countries: trim(p.data.countries, COUNTRY_HISTORY_RECENT_DAYS),
    },
  };
}

/**
 * An ungrouped exchange-reserves read: the newest point alone, beside the window's change. The
 * other points are the series a grouped read asks for. `unknowns` follows: the kept point's keys
 * move to index 0 and the dropped points' keys go, so no reason names a point that is not there.
 */
export function withLastReservePoint(payload: unknown): unknown {
  const body = asRecord(payload);
  const data = asRecord(body?.data);
  if (body === null || data === null || !Array.isArray(data.points)) return payload;
  const last = data.points.length - 1;
  const unknowns = asRecord(body.unknowns);
  const remapped =
    unknowns === null
      ? body.unknowns
      : Object.fromEntries(
          Object.entries(unknowns).flatMap(([key, reason]) => {
            const m = /^data\.points\.(\d+)(\..*)?$/.exec(key);
            if (m === null) return [[key, reason]];
            return Number(m[1]) === last ? [[`data.points.0${m[2] ?? ""}`, reason]] : [];
          }),
        );
  return {
    ...body,
    data: { ...data, points: data.points.slice(-1) },
    ...(unknowns === null ? {} : { unknowns: remapped }),
  };
}

/**
 * Address rows an exchange-reserves answer carries; the rest are counted, never silently cut. Above
 * every labelled address (59 today), so a list the page shows is one Zeno can state whole.
 */
const MAX_ADDRESS_ROWS = 80;

/**
 * An exchange-reserves read's per-address list as one line per address, largest balance first,
 * an unmeasured balance last and counted. The route's rows are in label order with reasons keyed
 * by index, so sorting them in place would leave each reason on another address: the reason
 * becomes the line's own words instead, and the index-keyed reasons go.
 */
export function withAddressRows(payload: unknown): unknown {
  const body = asRecord(payload);
  if (body === null || !Array.isArray(body.addresses)) return payload;
  const zatOf = (v: unknown): number | null => {
    const zat = asRecord(v)?.zat;
    return typeof zat === "number" ? zat : null;
  };
  const rows = body.addresses.map((a) => {
    const r = asRecord(a);
    return {
      address: typeof r?.address === "string" ? r.address : "?",
      exchange: typeof r?.exchange === "string" ? r.exchange : "?",
      balance: zatOf(r?.balance),
      change: zatOf(r?.change),
    };
  });
  rows.sort((a, b) =>
    a.balance === null
      ? b.balance === null
        ? 0
        : 1
      : b.balance === null
        ? -1
        : b.balance - a.balance,
  );
  const signed = (zat: number) => `${zat > 0 ? "+" : ""}${formatZecAmount(zat)} ZEC`;
  const kept = rows.slice(0, MAX_ADDRESS_ROWS);
  const { addresses: _addresses, ...rest } = body;
  void _addresses;
  const unknowns = asRecord(body.unknowns);
  return {
    ...rest,
    addressRows: kept.map(
      (r) =>
        `${r.address} (${r.exchange}): ${r.balance === null ? "balance unmeasured" : `${formatZecAmount(r.balance)} ZEC`}, ${r.change === null ? "change unmeasured" : `${signed(r.change)} over the window`}`,
    ),
    addressesListed: rows.length,
    addressesUnmeasured: rows.filter((r) => r.balance === null).length,
    addressesOmitted: rows.length - kept.length,
    ...(unknowns === null
      ? {}
      : {
          unknowns: Object.fromEntries(
            Object.entries(unknowns).filter(([key]) => !key.startsWith("addresses.")),
          ),
        }),
  };
}

/**
 * An ungrouped exchange-flows read: the window's totals alone. The per-period points are what a
 * grouped read asks for; their `unknowns` keys go with them, so no reason names a missing point.
 */
export function withoutFlowPoints(payload: unknown): unknown {
  const body = asRecord(payload);
  const data = asRecord(body?.data);
  if (body === null || data === null) return payload;
  const { points: _points, ...rest } = data;
  void _points;
  const unknowns = asRecord(body.unknowns);
  return {
    ...body,
    data: rest,
    ...(unknowns === null
      ? {}
      : {
          unknowns: Object.fromEntries(
            Object.entries(unknowns).filter(([key]) => !key.startsWith("data.points.")),
          ),
        }),
  };
}

/** The most post-quantum balance steps one quantum read hands the model: the newest ones. */
export const QUANTUM_PQ_POINTS = 48;
/** The most recorded days of the key-on-chain share it hands over: the newest, as for series. */
export const QUANTUM_HISTORY_DAYS = 90;

/**
 * `/v1/analytics/quantum` for the model, without the tip's post-quantum totals (the facet's
 * `/v1/post-quantum` states them): the post-quantum balance steps trimmed to the newest
 * `QUANTUM_PQ_POINTS` and the daily record to the newest `QUANTUM_HISTORY_DAYS`, each with how
 * many there were, and each step's bucket start in UTC beside the unix second (`at` names no time
 * suffix the generic sibling rule would recognise).
 */
export function enrichQuantum(payload: unknown): unknown {
  if (typeof payload !== "object" || payload === null) return payload;
  const p = payload as {
    data?: {
      postQuantum?: { points?: unknown } | null;
      keyShareHistory?: { points?: unknown } | null;
    };
  };
  if (!p.data) return payload;
  const data: Record<string, unknown> = { ...p.data };
  const pq = p.data.postQuantum;
  if (pq && Array.isArray(pq.points)) {
    const all = pq.points as { at?: unknown }[];
    const kept = all.slice(-QUANTUM_PQ_POINTS).map((point) => ({
      ...point,
      ...(typeof point.at === "number" ? { atUtc: new Date(point.at * 1000).toISOString() } : {}),
    }));
    // The balance, addresses and spends at the tip are /v1/post-quantum's, read beside this on the
    // same facet: dropped here so one turn holds one current figure, not two at two heights.
    const {
      balance: _balance,
      fundedAddresses: _funded,
      spends: _spends,
      ...rest
    } = pq as Record<string, unknown>;
    data.postQuantum = { ...rest, points: kept, pointsShown: kept.length, pointsTotal: all.length };
  }
  const history = p.data.keyShareHistory;
  if (history && Array.isArray(history.points)) {
    const kept = history.points.slice(-QUANTUM_HISTORY_DAYS);
    data.keyShareHistory = {
      ...history,
      points: kept,
      pointsShown: kept.length,
      pointsTotal: history.points.length,
    };
  }
  return { ...p, data };
}
