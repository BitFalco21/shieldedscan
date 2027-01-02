/**
 * The public wire contract: /v1's own types, owned by /v1.
 *
 * Deliberately not the domain types, and importing nothing from `@/domain` (a test pins this
 * by reading the file). The private API speaks domain types verbatim so the frontend and
 * `src/domain/` evolve in lockstep; a public contract cannot, since every rename would break
 * strangers. `map.ts` is the one place the two meet, and this file is the frozen half.
 *
 * ## Nulls carry reasons
 *
 * Every nullable field's key is always emitted: an omitted key behaves differently from an
 * explicit null under a spread. Where a null is ambiguous, a sibling `unknowns` map names why,
 * from a closed vocabulary:
 *
 *   { "feeZat": null, "unknowns": { "feeZat": "indeterminate" } }
 *
 * A consumer writing `value || 0` now has to delete a stated reason to do it.
 */

/** Why a field is null. Closed vocabulary — additions are a versioned API change. */
export type V1UnknownReason =
  /** Encrypted on-chain, hidden by design. Render as private, never as zero. */
  | "shielded"
  /** We have no measurement right now (cold tracker, no venue figure). Retry later. */
  | "unmeasured"
  /** Real and knowable, but not carried in this view — fetch the detail endpoint. */
  | "omitted"
  /** Did not exist at this height or ingestion time. Permanent for this object. */
  | "nonexistent"
  /** Public inputs exist but the answer would require a guess. Permanent. */
  | "indeterminate"
  /** Measured, but too long ago to speak for now (an attestation verdict). Retry later. */
  | "stale";

/** Field-path → reason, present on a resource only when something in it is null. */
export type V1Unknowns = Record<string, V1UnknownReason>;

/** Every percentage travels with its denominator — never a bare number. */
export interface V1Share {
  pct: number;
  numerator: number;
  denominator: number;
}

/** Keyset page. No totals, no page numbers: a real index seek knows neither. */
export interface V1Page<T> {
  items: T[];
  nextCursor: string | null;
  prevCursor: string | null;
}

export interface V1Error {
  error: {
    code:
      | "invalid_parameter"
      | "unknown_parameter"
      | "not_found"
      | "method_not_allowed"
      | "rate_limited"
      | "upstream_unavailable"
      | "internal"
      /** `format` on an endpoint whose data may not leave as a file (cross-chain swaps). */
      | "not_exportable"
      /** An address export past its row cap; the body names the count, the cap and the dataset. */
      | "export_too_large"
      /** An address with more entries than one read covers; its transactions page. */
      | "too_large";
    message: string;
  };
  requestId: string;
  asOf: number;
}

/**
 * What a zero-indexer hub said about a txid this API has no record of. `found`: it arrived here
 * while being looked up; ask again. `queued`: the hub holds it
 * for its next batch, so it is in no node's mempool yet. `published`: it is public now; ask again.
 * `unknown`: the hub does not hold it either. `unavailable`: the hub could not be asked.
 * `off`: this deployment asks no hub. The batch fields are an estimate and are null unless queued.
 */
export interface V1HubQueue {
  txid: string;
  state: "found" | "queued" | "published" | "unknown" | "unavailable" | "off";
  nextFlushHeight: number | null;
  blocksToFlush: number | null;
  tipHeight: number | null;
  checkedAt: number;
}

/** A transaction 404: the error, plus the hub's answer (null for an id that is not 64 hex). */
export interface V1TransactionNotFound extends V1Error {
  hubQueue: V1HubQueue | null;
}

// ---------------------------------------------------------------------------- coverage

/**
 * What an aggregate actually covers, stated in the response rather than only in the docs, so a
 * floor is never presented as a total.
 */
export interface V1FloorCoverage {
  basis: "floor";
  scope: "public-swap-protocols";
  excludes: string[];
  venues: { protocol: string; enabled: boolean; live: boolean }[];
  firstAt: number | null;
  lastAt: number | null;
}

export interface V1SampleCoverage {
  basis: "sample";
  sampled: number;
  population: number;
  extrapolated: false;
}

export interface V1ObservedCoverage {
  basis: "observed";
  observer: "single-node";
  networkCensus: false;
  observingSince: number;
  pollIntervalSeconds: number;
  detectionLimit: string;
}

// ---------------------------------------------------------------------------- resources

export interface V1Status {
  height: number;
  bestBlockHash: string;
  lastBlockTimestamp: number;
  circulatingSupplyZat: number;
  /** Absent on testnet, like the change and the venues: a testnet coin has no market. */
  priceUsd?: number | null;
  priceChange24hPct?: number | null;
  txCount24h: number | null;
  fullyShieldedPct24h: V1Share | null;
  crosschain?: { venues: { protocol: string; enabled: boolean; live: boolean }[] };
  unknowns?: V1Unknowns;
  asOf: number;
}

export interface V1PoolBalance {
  pool: "transparent" | "sprout" | "sapling" | "orchard" | "ironwood" | "lockbox" | "fdldf";
  balanceZat: number;
  shielded: boolean;
  /** False for the two lockboxes (NU6 deferred subsidy, NU8 FDLDF) and Sprout from NU7. */
  spendable: boolean;
  shareOfShielded: V1Share | null;
}

export interface V1Supply {
  heightReadAt: number;
  maxSupplyZat: number;
  /** Every pool plus `nsmZat`: issued ZEC, wherever it now sits. */
  minedZat: number;
  unminedZat: number;
  /**
   * ZEC removed from circulation into the NSM balance (ZIP 235 from NU7, less ZIP 237's
   * reissuance). In no pool, so not circulating. Null when the node does not report it.
   */
  nsmZat: number | null;
  shieldedZat: number;
  /** `shieldedZat` sums the four shielded pools; the lockbox is deliberately outside it. */
  shieldedZatExcludes: string[];
  pools: V1PoolBalance[];
  /** True when the node reported every pool; a partial partition cannot claim to sum. */
  partitionComplete: boolean;
  asOf: number;
}

export interface V1CirculatingSupply {
  /** The spendable pools: never the lockbox, not Sprout from NU7, and never the NSM balance. */
  circulatingZat: number;
  /** The same figure as a ZEC decimal string with all eight places — what the text form serves. */
  circulatingZec: string;
  heightReadAt: number;
  excludes: string[];
  asOf: number;
}

/** ZIP-317 conventional fees — a wallet standard, so serving it asserts no guess. */
export interface V1Fees {
  standard: string;
  /** Per logical action, from `marginalFeeSinceHeight` on; `previousMarginalFeeZat` before it. */
  marginalFeeZat: number;
  marginalFeeSinceHeight: number;
  previousMarginalFeeZat: number;
  graceActions: number;
  formula: string;
  logicalActions: string;
  examples: { description: string; logicalActions: number; conventionalFeeZat: number }[];
  notes: string[];
  asOf: number;
}

/**
 * One consensus funding or lockbox stream at a height, exactly as the node reports it.
 *
 * `recipient` and `specification` are the node's own label and ZIP link, which can name an
 * earlier revision than the one in force and change with a node release while the amounts stay
 * the same. Both are passed through rather than rewritten, since consensus publishes no such
 * mapping.
 */
export interface V1SubsidyStream {
  recipient: string;
  /** The node's own ZIP link for this stream, published beside the amount, not chosen here. */
  specification: string;
  valueZat: number;
  /** The consensus-fixed payout address, or null for a stream paid into a pool. */
  address: string | null;
  share: V1Share | null;
}

export interface V1SubsidyBreakdown {
  totalZat: number;
  minerZat: number;
  fundingStreamsZat: number;
  lockboxZat: number;
  /**
   * The same split as percentages, so no consumer has to divide. Null only if the node reports a
   * non-positive total subsidy, which consensus does not produce.
   */
  minerShare: V1Share | null;
  fundingStreamsShare: V1Share | null;
  lockboxShare: V1Share | null;
  /**
   * Every active stream, named. `[]` means the node reported none at this height: funding streams
   * before Canopy and from NU8 (3,685,000), where ZIP 1018 ends the ZCG stream and adds the FDLDF
   * lockbox stream; lockbox streams before NU6 and at or past 6,132,390, where both end. An empty
   * array there means the streams as currently legislated have run out, not that the miner keeps
   * the whole subsidy for good.
   */
  fundingStreams: V1SubsidyStream[];
  lockboxStreams: V1SubsidyStream[];
}

/** One change in the per-block subsidy. `before` is the split at `height − 1`, `after` at `height`. */
export interface V1HalvingEvent {
  /** `halving`, or `block-time-change` for Blossom — where the subsidy halved WITH the block interval and issuance per day did not move. */
  kind: "halving" | "block-time-change";
  height: number;
  /** Unix seconds of the block at `height`; null while it is still ahead (or without an index). */
  at: number | null;
  atUtc: string | null;
  before: V1SubsidySplit;
  after: V1SubsidySplit;
}

export interface V1SubsidySplit {
  totalZat: number;
  minerZat: number;
  fundingStreamsZat: number;
  lockboxZat: number;
}

export interface V1Halving {
  height: number;
  /** The next halving's activation height — a consensus constant, boundary-verified against the node. */
  halvingHeight: number;
  blocksRemaining: number;
  /** Recent block time until NU7, its 25-second target after. An estimate and labelled as one. */
  estimatedSecondsRemaining: number;
  estimatedAt: string;
  /** Both read from the node's own `getblocksubsidy`, never recomputed here. */
  currentSubsidy: V1SubsidyBreakdown;
  nextSubsidy: V1SubsidyBreakdown;
  /**
   * Every subsidy change so far and the next halving, oldest first, Blossom's block-time change
   * included and labelled as not a halving.
   */
  events: V1HalvingEvent[];
  asOf: number;
}

export interface V1DailyPrice {
  day: string;
  usd: number;
  /** Which aggregator this day came from. Never omitted — see /v1/prices/daily notes. */
  source: string;
  /**
   * In another currency only: the close in that currency, the USD close times that day's rate,
   * null when the day has no rate (never the USD figure).
   */
  close?: number | null;
  /** In another currency only, on a page row: the day the rate was published. */
  rateDay?: string | null;
}

export interface V1DailyPrices {
  /** The currency `close` is stated in; `usd` when no other was asked for. */
  currency: string;
  items: V1DailyPrice[];
  /** The returned page's first and last day. */
  firstDay: string | null;
  lastDay: string | null;
  /** The whole series' first and last day, whatever the page: page to a day with `from`/`to`. */
  availableFrom: string | null;
  availableTo: string | null;
  /**
   * The highest and lowest stored close over the whole series, unaffected by `from`/`to` or the
   * row cap, so the record is answerable from any page. Null only when the table is empty.
   */
  allTimeHigh: V1DailyPrice | null;
  allTimeLow: V1DailyPrice | null;
  sources: string[];
  /** The row cap, and whether this page hit it: a capped page is never mistaken for a whole one. */
  maxRows: number;
  truncated: boolean;
  unknowns?: V1Unknowns;
  asOf: number;
}

/** The chain header facts, with the live stats' nulls always emitted and explained. */
export interface V1ChainInfo {
  height: number;
  bestBlockHash: string;
  lastBlockTimestamp: number;
  circulatingSupplyZat: number;
  /** Absent on testnet, like the change. */
  priceUsd?: number | null;
  priceChange24hPct?: number | null;
  txCount24h: number | null;
  fullyShieldedPct24h: number | null;
  unknowns?: V1Unknowns;
  asOf: number;
}

/**
 * What each pool held once a block was applied, `shieldedZat` being the shielded pools together. A
 * null is `nonexistent` before the pool's upgrade and `unmeasured` where the node did not state it.
 */
export interface V1BlockPoolBalances {
  transparentZat: number | null;
  sproutZat: number | null;
  saplingZat: number | null;
  orchardZat: number | null;
  ironwoodZat: number | null;
  lockboxZat: number | null;
  fdldfZat: number | null;
  shieldedZat: number | null;
}

/** One block, list and detail alike; only the list nulls `totalFeeZat` (`omitted`). */
export interface V1Block {
  height: number;
  hash: string;
  prevHash: string;
  timestamp: number;
  sizeBytes: number;
  txCount: number;
  difficulty: number;
  /**
   * Who mined it, on the coinbase's own evidence. `shielded` means the coinbase pays a
   * shielded pool (ZIP 213) and the payee is not public; `address` is null then and for
   * `unknown`.
   */
  minerKind: "transparent" | "shielded" | "unknown";
  minerAddress: string | null;
  /** Attacker-controlled bytes, already stripped to printables at the parse boundary. */
  coinbaseTag: string | null;
  /** What this block CONTAINS — the coinbase counts as transparent here, by convention. */
  contents: {
    transparent: number;
    mixed: number;
    shielded: number;
    /**
     * Transactions that used each shielded pool (carried a bundle in it). A pool migration uses
     * two pools and counts in both, so these do not sum to the kind counts above.
     */
    pools: { ironwood: number; orchard: number; sapling: number; sprout: number } | null;
  };
  totalFeeZat: number | null;
  /**
   * What the coinbase paid out in total: the subsidy it paid plus the fees it kept. The part of the
   * subsidy credited to a lockbox (from NU6) has no output and is not in it.
   *
   * Not the same quantity as `/v1/network/halving`'s subsidy, which is consensus arithmetic for a
   * height; this is what the block actually paid, a shielded coinbase's included: ZIP 213 hides
   * its payee, not its amount. Null when it could not be derived; `unknowns` says so.
   */
  blockRewardZat: number | null;
  /**
   * The miner's own share: `blockRewardZat` minus the funding streams below. A funding stream is
   * a consensus-fixed output, so subtracting it is arithmetic, not a guess about change outputs.
   */
  minerRewardZat: number | null;
  /**
   * The coinbase outputs that did not pay the miner, by consensus.
   *
   * An empty array is a MEASUREMENT — from NU8 there are none — and is distinguishable from
   * an unreadable coinbase, which nulls the two figures above and files a reason in `unknowns`.
   */
  fundingStreams: V1TxSide[];
  unknowns?: V1Unknowns;
}

/**
 * What a transaction did to the shielded boundary.
 *
 * - `shielding`: transparent value entered the shielded pools.
 * - `unshielding`: shielded value left them to a transparent address.
 * - `shielded`: value stayed inside the pools and never crossed. Always paired with
 *   `kind: "shielded"`, so it is that same fact on a second axis.
 * - `null`: the question does not apply (`transparent`, `coinbase`), or a `mixed`
 *   transaction moved value both ways. A migration between two pools is null too: naming one
 *   direction there would be a guess, and `/v1/privacy/transactions/{txid}` reports the
 *   migration explicitly instead.
 *
 * These are the protocol's own verbs, the same words the site uses. Earlier values
 * (`t-to-z` / `z-to-t` / `z-to-z`) were renamed shortly after launch; there is no plan for a
 * second rename.
 */
export type V1TxDirection = "shielding" | "unshielding" | "shielded" | null;

/** A transparent input or output. `address` is null when the script names none or several. */
export interface V1TxSide {
  address: string | null;
  valueZat: number;
}

/**
 * Post-quantum transparent coins (ZIP 273, draft; NU8) across the chain, read from the chain index
 * at `heightReadAt`. `unspentZat` is public value spendable only with a post-quantum (Bonsai)
 * signature; an address is a lock, so `fundedAddresses` counts locks holding a balance.
 */
export interface V1PostQuantum {
  heightReadAt: number;
  unspentZat: number;
  unspentOutputs: number;
  fundedAddresses: number;
  addressesEverPaid: number;
  spends: number;
  asOf: number;
}

/**
 * A transaction's transparent input or output. `pqLock` is the 32-byte lock commitment (hex) of a
 * post-quantum one (NU8, ZIP 273), null on every legacy entry. A post-quantum entry's `address` is
 * the lock's canonical `tu` address: the chain records only the lock, and this API writes it as the
 * unified address holding that one post-quantum receiver.
 */
export interface V1TxIoSide extends V1TxSide {
  pqLock: string | null;
}

/** The full single transaction. `rawHex` rides only when explicitly asked for. */
export interface V1TransactionDetail {
  txid: string;
  blockHeight: number | null;
  blockHash: string | null;
  timestamp: number;
  sizeBytes: number;
  version: number;
  lockTime: number | null;
  expiryHeight: number | null;
  kind: "transparent" | "shielded" | "mixed" | "coinbase";
  direction: V1TxDirection;
  pools: string[];
  feeZat: number | null;
  /**
   * The transparent sides, capped — see `transparentInputCount` below.
   *
   * ALWAYS read the counts rather than these arrays' lengths when you need to know how many
   * inputs or outputs a transaction has. The arrays are a window; the counts are the fact.
   */
  transparentInputs: V1TxIoSide[];
  transparentOutputs: V1TxIoSide[];
  /**
   * The true number of transparent inputs and outputs, always emitted, never capped, so a
   * capped array can never masquerade as a complete one. The count is the authority and the
   * array is a page of it.
   */
  transparentInputCount: number;
  transparentOutputCount: number;
  /**
   * Present only when an array was capped, naming which and where to resume.
   *
   * `inputsFrom`/`outputsFrom` are ordinal offsets, not keyset cursors: the one place this API
   * uses an offset. It is exact because a confirmed transaction is immutable, so its input at
   * ordinal 1,000 is the same input on every request.
   */
  truncated?: {
    transparentInputs?: { returned: number; total: number; resumeWith: string };
    transparentOutputs?: { returned: number; total: number; resumeWith: string };
  };
  bundles: {
    sprout: { joinSplits: number } | null;
    sapling: { spends: number; outputs: number; valueBalanceZat: number } | null;
    orchard: { actions: number; valueBalanceZat: number } | null;
    ironwood: { actions: number; valueBalanceZat: number } | null;
  };
  /**
   * What the transaction did, in one sentence built only from what the chain states — the same
   * words the transaction page shows. It never names an output as "the" payment; `notOnChain`
   * says what the chain does not record.
   */
  summary: { text: string; notOnChain: string };
  /**
   * The public cross-chain swaps this transaction is the Zcash leg of, on the protocols this
   * explorer indexes (NEAR Intents, Maya, THORChain). `total: 0` is an answer — not a swap leg
   * there; null means the swap store could not be read. Absent on testnet, which no protocol swaps.
   */
  crosschain?: { total: number; transfers: V1Transfer[] } | null;
  rawHex?: string;
  unknowns?: V1Unknowns;
  asOf: number;
}

/**
 * An address. A shielded or unified address answers 200 with an explanation and NO balance
 * keys — its history is encrypted on-chain, and a null balance would still imply one exists
 * to look up. That refusal is the point, not a limitation.
 */
export type V1Address =
  | {
      /**
       * A post-quantum transparent address (ZIP 273, draft; NU8): a `tu` unified address whose
       * receiver locks outputs to `pqLock`. Its payments are public, found on chain by that lock.
       * Totals are exact as of the indexed tip. `spendCount` counts spends of its outputs on chain:
       * for a single-key address each carries that key's signature, so it is a floor on the
       * signatures the key has made, which a post-quantum key may make a limited number of times
       * (ZIP 274, draft).
       */
      kind: "post-quantum";
      address: string;
      pqLock: string;
      balanceZat: number;
      totalReceivedZat: number;
      totalSentZat: number;
      txCount: number;
      spendCount: number;
      /** Its place on the rich list, at `rankAsOfHeight`; null when it holds nothing. */
      rank: number | null;
      rankAsOfHeight: number | null;
      /** Present when the address also carries a shielded receiver, whose payments are private. */
      note?: string;
      firstSeen: { height: number; timestamp: number } | null;
      lastSeen: { height: number; timestamp: number } | null;
      unknowns?: V1Unknowns;
      asOf: number;
    }
  | {
      kind: "transparent";
      address: string;
      balanceZat: number;
      totalReceivedZat: number;
      totalSentZat: number;
      /**
       * Where this address stands on the transparent rich list, or null.
       *
       * Always present, and null is two different facts told apart by `unknowns.rank`:
       * `nonexistent` means the address holds nothing, so it is on no rich list; `unmeasured` means
       * the index is unreachable.
       *
       * An ordinal without a denominator: a rank reads correctly alone, and the holder count is
       * served by `/v1/rich-list/distribution`.
       */
      rank: number | null;
      /**
       * Transactions this address appears in, counted once per transaction.
       *
       * Null means not computed yet (`unknowns.txCount = "unmeasured"`), never "none": an address
       * with a balance has been in at least one transaction. Same convention as
       * `V1RichListEntry.txCount`.
       */
      txCount: number | null;
      /**
       * The height of the balances `rank` was counted among: the rich list's own height, not the
       * tip, which runs ahead of it whenever ingestion trails. Null when the rich list has never
       * been built.
       *
       * `balanceZat` and `txCount` are not as of this height: both come from the chain index and
       * are current.
       */
      rankAsOfHeight: number | null;
      /** The address's first and last block on-chain; null when the index could not say. */
      firstSeen: { height: number; timestamp: number } | null;
      lastSeen: { height: number; timestamp: number } | null;
      unknowns?: V1Unknowns;
      asOf: number;
    }
  | { kind: "sapling"; address: string; note: string; asOf: number }
  | {
      kind: "unified";
      address: string;
      /** The network the address encodes; null when it does not decode. */
      network: string | null;
      /**
       * Its receivers, decoded by ZIP 316 (public by construction: they are the address string);
       * null when it does not decode, never a partial list.
       */
      receivers: V1UnifiedReceiver[] | null;
      receiversNote: string;
      note: string;
      unknowns?: V1Unknowns;
      asOf: number;
    };

/**
 * One receiver inside a unified address. Orchard has no standalone address form, so its
 * `address` is null and `note` says why.
 */
export interface V1UnifiedReceiver {
  type: string;
  address: string | null;
  note?: string;
  typecode?: number;
  /** A post-quantum receiver's lock commitment (hex): what its outputs carry on chain. */
  pqLock?: string;
}

/**
 * One holder on the transparent rich list.
 *
 * A balance here is `sum(outputs to the address) − sum(inputs from it)` over the chain index:
 * exact, not an estimate, and checked against the node's own `getaddressbalance`.
 *
 * No label field. The site names a few addresses under a per-entry evidence standard, but a
 * name travelling without the basis that qualifies it would turn a second-hand attribution
 * into an apparent fact for whoever consumes it next. This is an omission, not a `refused`
 * entry.
 *
 * No entity grouping, here or anywhere. One address is one address: an exchange holds
 * thousands, and one address can hold thousands of people's coins.
 */
export interface V1RichListEntry {
  /** Rank by balance, stored in the view when it is built so it cannot disagree with it. */
  rank: number;
  address: string;
  balanceZat: number;
  /** Lifetime received — outputs only. A balance says nothing about what has passed through. */
  receivedZat: number;
  firstHeight: number;
  lastHeight: number;
  /**
   * Transactions this address appears in, counted once per transaction.
   *
   * Null means not computed yet, never "none": an address in this view has been in at least one
   * transaction. Carries `unknowns.txCount = "unmeasured"` when null.
   */
  txCount: number | null;
  unknowns?: V1Unknowns;
}

/**
 * A page of the rich list.
 *
 * `height` is the height the balances cover, not the chain tip (the balances trail it whenever
 * ingestion does). It is on the page because a caller paging the list
 * has no other way to learn it.
 */
export interface V1RichListPage extends V1Page<V1RichListEntry> {
  height: number;
  asOf: number;
}

/**
 * One labelled address. `flag` names the investigator behind a theft label; no other label states
 * where it came from.
 */
export interface V1Label {
  address: string;
  name: string;
  /**
   * `external`: a third party attributes it and this explorer repeats them, unverified.
   * `self-declared`: the holder published it. For a mining pool's payout address,
   * `pool-published`: the pool's own data names it; `coinbase-tag`: the pool's own marker is on
   * the address's blocks, which is self-declared and could be copied.
   */
  basis: "external" | "self-declared" | "pool-published" | "coinbase-tag";
  /** `mining-pool`: a pool's payout address, named after the pool. `entity`: every other label. */
  category: "entity" | "mining-pool";
  /** The pool a `mining-pool` label names; null on every other label. */
  miningPool: { id: string; name: string } | null;
  /** Present on an address a named investigator flagged in a theft; null otherwise. */
  flag: { by: string; url: string } | null;
  /** Current transparent balance. Zero is a measurement: the address holds nothing. */
  balanceZat: number;
  /** Place on the transparent rich list as of `rankHeight`. Null carries its reason in `unknowns`. */
  rank: number | null;
  unknowns?: V1Unknowns;
}

export interface V1Labels {
  /** What a label is and is not, carried on every response so it travels with the names. */
  notice: string;
  count: number;
  labels: V1Label[];
  /** The height of the balances the ranks were counted among, never the tip. */
  rankHeight: number;
  asOf: number;
}

/** One balance band: how many addresses are in it and how much they hold between them. */
export interface V1DistributionBand {
  /** Inclusive lower bound in zatoshi. The top band has no upper bound. */
  fromZat: number;
  addresses: number;
  totalZat: number;
  /** This band's share of transparent value — never of circulating supply. */
  share: V1Share | null;
}

/** The cumulative share held by the top N addresses. */
export interface V1TopHolderShare {
  count: number;
  totalZat: number;
  share: V1Share | null;
}

/**
 * How transparent ZEC is spread across addresses.
 *
 * Every share here has transparent value as its denominator, never circulating supply; the two
 * differ by roughly a third, which is why `V1Share` carries its denominator.
 *
 * No Gini coefficient and no inequality claim: an address is not an owner, so a single number
 * measuring how unequally ZEC is held is not supported by this data.
 */
export interface V1RichListDistribution {
  /** The height the balances cover, as on the page. Never the tip. */
  height: number;
  /** Addresses holding more than nothing. */
  addressCount: number;
  /** Every positive balance summed — the denominator for every share here. */
  totalZat: number;
  /**
   * Transparent value belonging to no single address: bare-pubkey outputs the parser does not
   * attribute, OP_RETURN, multisig (~798 ZEC). Post-quantum holders are on the list, so not in it.
   * Carried because it is almost all of the gap between
   * `totalZat` and the node's transparent value pool.
   *
   * Reconcile at a fixed height: the two readings drift apart at the block rate, so comparing at
   * different moments manufactures an error that is only elapsed time. At one height,
   * `totalZat + unattributedZat` has been observed ~2 ZEC above the node's pool (0.000017%); the
   * remainder is not claimed to be zero.
   */
  unattributedZat: number;
  bands: V1DistributionBand[];
  topHolders: V1TopHolderShare[];
  asOf: number;
}

/** What a query resolves to — identifiers only; fetch the object from its own endpoint. */
export interface V1SearchResult {
  query: string;
  resolvesTo:
    | { type: "block"; height: number; hash: string }
    | { type: "transaction"; txid: string }
    | { type: "address"; address: string; kind: string | null }
    | null;
  asOf: number;
}

/**
 * One row of the public transaction list. Lean: no I/O arrays (the detail and privacy
 * endpoints carry structure) and no value field, because a fully shielded row has no public
 * amount and any stand-in would sit beside real figures as if comparable.
 */
export interface V1TransactionListItem {
  txid: string;
  blockHeight: number;
  blockHash: string;
  timestamp: number;
  sizeBytes: number;
  kind: "transparent" | "shielded" | "mixed" | "coinbase";
  /** What this transaction did to the shielded boundary — see {@link V1TxDirection}. */
  direction: V1TxDirection;
  /** Shielded pools this transaction touched, newest protocol first. */
  pools: string[];
  /**
   * Null is two different facts and `unknowns.feeZat` says which: `nonexistent` on a
   * coinbase (it pays no fee, by consensus), `indeterminate` where an input could not be
   * resolved. Never 0 for either.
   */
  feeZat: number | null;
  unknowns?: V1Unknowns;
}

export interface V1TransactionPrivacy {
  txid: string;
  blockHeight: number | null;
  kind: "transparent" | "shielded" | "mixed" | "coinbase";
  /** What this transaction did to the shielded boundary — see {@link V1TxDirection}. */
  direction: V1TxDirection;
  /** Shielded pools this transaction touched, newest protocol first. */
  pools: string[];
  /**
   * Net zatoshis into (+) or out of (−) the pools that PUBLISH a value balance. Null when
   * no pool on this transaction does (Sprout publishes none) — never a fabricated zero.
   */
  netShieldedZat: number | null;
  netShieldedBasis: string;
  /** Transparent value moved; null when nothing about the value is public. */
  publicValueZat: number | null;
  /** A turnstile migration, when the transaction provably is one. */
  migration: { fromPools: string[]; toPool: string; amountZat: number } | null;
  bundles: {
    sprout: { joinSplits: number } | null;
    sapling: { spends: number; outputs: number; valueBalanceZat: number } | null;
    orchard: { actions: number; valueBalanceZat: number } | null;
    ironwood: { actions: number; valueBalanceZat: number } | null;
  };
  /** Machine-readable: what this API will never claim about this transaction. */
  notKnowable: string[];
  unknowns?: V1Unknowns;
  asOf: number;
}

export interface V1TransferLeg {
  chain: string;
  /** Null when the venue never published a ticker — never the chain's native symbol. */
  asset: string | null;
  amount: number | null;
  usdAtSwap: number | null;
  txHash: string | null;
  address: string | null;
  /** Zcash leg only: the address family, from the site's single classifier. */
  addressKind?: "transparent" | "post-quantum" | "sapling" | "unified" | null;
}

export interface V1Transfer {
  id: string;
  protocol: string;
  direction: "in" | "out";
  status: "completed" | "pending" | "refunded";
  timestamp: number;
  zecAmountZat: number;
  legs: { zcash: V1TransferLeg; counterpart: V1TransferLeg };
  counterpartIsSynthetic: boolean;
  /**
   * The venue's own record key (its deposit address). There is deliberately no top-level
   * usdValue: the two legs' USD figures differ by the venue's fee and must not be averaged.
   */
  venueRecordKey: string | null;
  unknowns?: V1Unknowns;
}

export interface V1Flows {
  coverage: V1FloorCoverage;
  in: V1FlowSide;
  out: V1FlowSide;
  asOf: number;
}

/** One direction's total, plus its per-chain breakdown. Totals never need adding up. */
export interface V1FlowSide extends V1FlowFigures {
  flows: V1Flow[];
}

export interface V1Flow extends V1FlowFigures {
  chain: string;
}

export interface V1FlowFigures {
  transfers: number;
  zecAmountZat: number;
  /**
   * The venues' own swap-time USD, summed, never a spot price applied to a historical amount:
   * ZEC's price has moved by a factor of ten across this data.
   *
   * Always emitted, zero included. `usdCoveredTransfers` is the denominator that makes it
   * quotable: where it is under `transfers`, some venue published no price and the dollar figure
   * is a floor within the floor that public-swap-venue coverage already makes it.
   */
  usdAtSwap: number;
  /** Transfers of the `transfers` above whose venue published a swap-time USD price. */
  usdCoveredTransfers: number;
}

/** One landing family's completed transfers. */
export interface V1DestinationBucket {
  addressKind: "transparent" | "post-quantum" | "sapling" | "unified" | null;
  shieldedCapable: boolean | null;
  transfers: number;
  zecAmountZat: number;
}

/** One counterpart chain's transfers by landing family (`groupBy=chain`). */
export interface V1ChainDestinations {
  chain: string;
  /** Every completed transfer from or to this chain, published address or not. */
  transfers: number;
  buckets: V1DestinationBucket[];
  /** Of this chain's classified transfers; null (reason `unmeasured`) when it has none. */
  shieldedCapableShare: V1Share | null;
}

export interface V1Destinations {
  direction: "in" | "out";
  /**
   * The narrowing applied, echoed so a caller can tell an older deployment that ignored `chain`,
   * `groupBy` or the window (it omits the key) from an answer to the question asked.
   */
  applied: {
    direction: "in" | "out";
    chain: string | null;
    groupBy: "none" | "chain";
    from: string | null;
    to: string | null;
  };
  coverage: V1FloorCoverage;
  buckets: V1DestinationBucket[];
  /** Share of CLASSIFIED transfers landing shielded-capable — denominator stated below. */
  shieldedCapableShare: V1Share | null;
  /** With `groupBy=chain`: every counterpart chain, most transfers first. Absent otherwise. */
  chains?: V1ChainDestinations[];
  shareDenominator: string;
  /** A capability claim only: which receiver a unified address paid into is not public. */
  receiverUsedIsNotPublic: true;
  /**
   * Keyed `buckets[i].addressKind` / `buckets[i].shieldedCapable` for the unclassified bucket,
   * the one place on this resource a null appears. Without a stated reason a consumer might
   * default `shieldedCapable` to `false`, understating the shielded-capable share.
   */
  unknowns?: V1Unknowns;
  asOf: number;
}

export interface V1ReorgEvent {
  detectedAt: number;
  height: number;
  depth: number;
  /** No longer in the chain — this log is the only place it survives. Never a link. */
  orphanedHash: string;
  replacedBy: string;
}

export interface V1ReorgSummary {
  scope: V1ObservedCoverage;
  observedCount: number;
  deepestDepth: number | null;
  /** Null, `unmeasured`, when it could not be read; the counts above stand. */
  orphanRate: V1OrphanRate | null;
  /** Every ISO week from the one observation began in to the running one, oldest first. */
  weeks: V1ReorgWeek[] | null;
  /** When `weeks` was read: it is held a few minutes, so it can be older than `asOf`. */
  weeksAsOf: number | null;
  unknowns?: V1Unknowns;
  asOf: number;
}

/** Orphaned blocks per hundred canonical ones, with both counts. */
export interface V1OrphanRateSpan {
  /** Null over no blocks, never 0. */
  ratePct: number | null;
  orphans: number;
  blocks: number;
}

export interface V1OrphanRate {
  /** When the rate was read; the trailing windows end here. */
  asOf: number;
  upgrade: { name: string; height: number; activatedAt: number | null } | null;
  windows: (V1OrphanRateSpan & {
    window: "24h" | "7d" | "30d" | "before-upgrade" | "since-upgrade";
    firstBlockAt: number | null;
    lastBlockAt: number | null;
    /** The window reaches back to before observation began, so it holds less than its name. */
    partial: boolean;
  })[];
  days: (V1OrphanRateSpan & { day: string; partial: boolean })[];
}

export interface V1ReorgWeek {
  /** The Monday the week starts on, UTC. */
  weekStart: string;
  reorgs: number;
  /** Null in a week with no reorg. */
  deepest: number | null;
  partial: boolean;
}

export interface V1MempoolSummary {
  pendingCount: number;
  totalSizeBytes: number;
  medianFeeZat: number | null;
  medianFeeRateZatPerByte: number | null;
  composition: {
    coverage: V1SampleCoverage;
    transparent: number;
    mixed: number;
    shielded: number;
  } | null;
  /** No percentage: a share over a sample would carry authority it does not have. */
  unknowns?: V1Unknowns;
  asOf: number;
}

/** One transaction our node holds unmined, as the node's own mempool entry states it. */
export interface V1PendingTransaction {
  txid: string;
  /** When our node last accepted it, unix seconds (new after a reorg); null when it gives no time. */
  seenAt: number | null;
  sizeBytes: number | null;
  /** Null when the node gives none it could mean, never 0 for unknown. */
  feeZat: number | null;
  feeRateZatPerByte: number | null;
  /** The pending transactions it spends from, the first few; `dependsOnCount` is all of them. */
  dependsOn: string[] | null;
  dependsOnCount: number | null;
  /** Null until our recorder has read the transaction's body. */
  kind: "transparent" | "mixed" | "shielded" | null;
  unknowns?: V1Unknowns;
}

export interface V1MempoolTransactions {
  basis: string;
  /** Everything our node held at `asOf`, not this page's length. */
  pendingCount: number;
  items: V1PendingTransaction[];
  nextCursor: string | null;
  asOf: number;
}

/**
 * One unspent output of an address. `scriptHex` is the script a spend must satisfy, null for a
 * post-quantum output, which has a lock and no script. Whether a mining reward made it is not said.
 */
export interface V1UnspentOutput {
  txid: string;
  outputIndex: number;
  valueZat: number;
  scriptHex: string | null;
  blockHeight: number;
}

/**
 * Every unspent output of one public address as of `block`, oldest first, never cut. `totalZat` is
 * the sum of the list; a pending transaction may already spend part of it.
 */
export interface V1UnspentOutputs {
  address: string;
  /** The lock of a post-quantum address, null on every other. */
  pqLock: string | null;
  block: { height: number; hash: string };
  count: number;
  totalZat: number;
  unspent: V1UnspentOutput[];
  /** Present when a post-quantum address also has a shielded receiver, whose coins are not here. */
  note?: string;
  asOf: number;
}

/** The action a registration rests on, with the depth it has on our chain. */
export interface V1NameBinding {
  action: "claim" | "update";
  txid: string;
  height: number;
  /** The block's time, unix seconds, from our index. */
  timestamp: number;
  /** Blocks from the binding's to `tipHeight`, both included. */
  confirmations: number;
}

export interface V1Name {
  /** The bare name that was looked up: lower case, no ending. */
  name: string;
  /**
   * `unverified`: the registry lists the name and our own checks excluded it. It is never reported
   * as `unregistered`, and carries no address.
   */
  status: "registered" | "expired" | "released" | "unregistered" | "unverified";
  /** Set only when `status` is `registered`. */
  address: string | null;
  /** Unix seconds; null for a registration that never expires (then with a reason) or for none. */
  expiresAt: number | null;
  /** Null unless `status` is `registered` or `expired`. */
  binding: V1NameBinding | null;
  /** The registry's own synced height when it was read. */
  indexerHeight: number;
  /** Our indexed tip at that read, which the figures above were compared with. */
  tipHeight: number;
  caveat: string;
  /** When the registry was read, unix seconds; expiry is judged at the time of the answer. */
  asOf: number;
  unknowns?: V1Unknowns;
}

export interface V1MonthPoint {
  periodStart: number;
  topHeight: number;
  txs: { transparent: number; mixed: number; shielded: number };
  balances: { sprout: number; sapling: number; orchard: number; ironwood: number };
  netFlowZat: number;
  fullyShieldedShare: V1Share;
  poolTouchingShare: V1Share;
}

export interface V1Monthly {
  interval: "month";
  balanceBasis: "period-closing-at-top-height";
  coinbase: "excluded";
  range: { from: number; to: number };
  points: V1MonthPoint[];
  asOf: number;
}

// ---------------------------------------------------------------- mining pools and the NSM

/** A ZEC amount: integer zatoshi beside its exact decimal. */
export interface V1Amount {
  zat: number;
  zec: string;
}

/**
 * A reward's worth in US dollars, as `/miners` values it: each closed UTC day at that day's stored
 * close, today's unfinished day at the live price. `floor` is true when a closed day had no stored
 * close: its ZEC is left out of `usd`, never priced at 0.
 */
export interface V1ValueUsd {
  usd: number;
  floor: boolean;
}

/** The trailing windows of whole UTC days served, today (unfinished) included. */
export type V1MiningWindowKey = "7d" | "30d" | "90d";

export interface V1MiningWindow {
  key: V1MiningWindowKey;
  /** First UTC day, inclusive. */
  fromDay: string;
  /** Today, inclusive and unfinished. */
  toDay: string;
  fromHeight: number | null;
  toHeight: number | null;
  daysComputed: number;
  daysExpected: number;
}

/** Blocks of one kind of payout, as a share of every block in the window. */
export interface V1BlockCount {
  blocks: number;
  share: V1Share | null;
}

/** One payout address over the window. */
export interface V1MinerRow {
  address: string;
  blocks: number;
  share: V1Share | null;
  /** What the coinbase paid it: subsidy share plus fee share. Already contains `fees`. */
  reward: V1Amount | null;
  /** The part of `reward` that came from fees. Never add it to `reward`. */
  fees: V1Amount | null;
  firstHeight: number;
  lastHeight: number;
}

/** A reviewed payout address of a pool, with how it was reviewed. */
export interface V1MiningPoolAddress extends V1MinerRow {
  basis: "pool-published" | "coinbase-tag";
}

export interface V1MiningPoolSummary {
  id: string;
  name: string;
  blocks: number;
  /** Of every block in the window, unattributed and unrecorded ones included. */
  share: V1Share | null;
  reward: V1Amount | null;
  fees: V1Amount | null;
  valueUsd: V1ValueUsd | null;
  /**
   * The part of `blocks` that is shielded coinbases the pool's reviewed marker names (basis
   * `coinbase-tag`), and what they paid into the pools: part of `reward`, never added to it.
   */
  shieldedBlocks: number;
  shieldedReward: V1Amount | null;
  /** Its reviewed addresses with a block in the window, largest first. */
  addresses: V1MiningPoolAddress[];
}

export interface V1MiningPools {
  query: { window: V1MiningWindowKey };
  coverage: { status: "complete" | "partial"; notes: string[] };
  source: { name: string; url: string };
  basis: string;
  data: {
    window: V1MiningWindow;
    /** The first day any figure here may include. */
    historyFrom: string;
    blocks: number;
    byKind: {
      transparent: V1BlockCount & { addresses: number };
      /**
       * A shielded coinbase (ZIP 213): its payee is not public, its amount is. `reward` is what
       * those coinbases paid into the pools, `fees` the miners' fee share inside it.
       */
      shieldedCoinbase: V1BlockCount & {
        reward: V1Amount | null;
        fees: V1Amount | null;
        valueUsd: V1ValueUsd | null;
      };
      noAddress: V1BlockCount;
      unrecorded: V1BlockCount;
    };
    /** Every reviewed pool with a block in the window, most blocks first. */
    pools: V1MiningPoolSummary[];
    /**
     * The shielded coinbases no reviewed marker names: `byKind.shieldedCoinbase` less every pool's
     * `shieldedBlocks`. With the pools, `unattributed`, `noAddress` and `unrecorded` it partitions
     * the window's blocks.
     */
    unnamedShieldedCoinbase: V1BlockCount & {
      reward: V1Amount | null;
      fees: V1Amount | null;
      valueUsd: V1ValueUsd | null;
    };
    /** Every transparent payout address no reviewed label names, together; never a pool. */
    unattributed: {
      blocks: number;
      addresses: number;
      share: V1Share | null;
      reward: V1Amount | null;
      fees: V1Amount | null;
      valueUsd: V1ValueUsd | null;
      /** Its largest addresses, each its own row: two are never merged. */
      largest: V1MinerRow[];
    };
  };
  unknowns: V1Unknowns;
  asOf: number;
}

export interface V1MiningPoolBlock {
  height: number;
  timestamp: number;
  time: string;
  /** The payout address; null on a shielded coinbase (reason `shielded`). */
  address: string | null;
  /** A shielded coinbase the pool's reviewed marker names. */
  shieldedCoinbase: boolean;
  reward: V1Amount | null;
}

export interface V1MiningPool {
  query: { window: V1MiningWindowKey; limit: number; cursor: string | null };
  coverage: { status: "complete" | "partial"; notes: string[] };
  source: { name: string; url: string };
  basis: string;
  data: {
    pool: { id: string; name: string };
    /** Every payout address reviewed for this pool, whether or not it mined in the window. */
    reviewedAddresses: { address: string; basis: "pool-published" | "coinbase-tag" }[];
    /** The marker that names its shielded coinbases, over the heights reviewed; none for most. */
    reviewedMarkers: {
      marker: string;
      fromHeight: number;
      toHeight: number | null;
      basis: "coinbase-tag";
    }[];
    window: V1MiningWindow;
    historyFrom: string;
    /** The pool over the window: zero blocks is a measurement, never an outage. */
    totals: Omit<V1MiningPoolSummary, "id" | "name">;
    /** Its newest blocks, newest first; `nextCursor` pages older, back to `historyFrom`. */
    blocks: { items: V1MiningPoolBlock[]; nextCursor: string | null };
  };
  unknowns: V1Unknowns;
  asOf: number;
}

/** A group in the per-period series: a reviewed pool, or one of the three that is not one. */
export interface V1MiningSeriesGroup {
  id: string;
  name: string;
  kind: "mining-pool" | "unattributed" | "shielded-coinbase" | "no-address";
}

export interface V1MiningSeriesCell {
  group: string;
  blocks: number;
  /** Of every block in the period, unrecorded ones included. */
  share: V1Share | null;
  reward: V1Amount | null;
  fees: V1Amount | null;
  /** On a pool, the part of `blocks` that is shielded coinbases its marker names; absent if none. */
  shieldedBlocks?: number;
}

/** A period's pools-to-a-majority figure, in blocks; the period's `blocks` is the denominator. */
export interface V1PoolMajority {
  pools: number | null;
  /** What the counted pools mined; when `pools` is null, what every reviewed pool mined. */
  poolsBlocks: number;
  top1Blocks: number;
  top3Blocks: number;
  reviewedBlocks: number;
}

export interface V1MiningPoolSeries {
  query: { interval: "day" | "month"; pool: string | null };
  coverage: { status: "complete" | "partial"; notes: string[] };
  source: { name: string; url: string };
  basis: string;
  data: {
    interval: "day" | "month";
    fromDay: string;
    toDay: string;
    groups: V1MiningSeriesGroup[];
    periods: {
      /** The period's first day. */
      period: string;
      /** It holds today and is still running. */
      partial: boolean;
      blocks: number;
      firstHeight: number | null;
      lastHeight: number | null;
      /** Only the groups that mined in the period; a group absent here mined no block in it. */
      groups: V1MiningSeriesCell[];
      /**
       * How many reviewed pools, largest first, mined 51% of the period's blocks, every block in the
       * denominator. Attribution could only lower `pools`, so it is a maximum. Null (reason
       * `indeterminate`) when every reviewed pool together mined less; `blocks` is then theirs.
       */
      majority: V1PoolMajority;
    }[];
  };
  unknowns: V1Unknowns;
  asOf: number;
}

export interface V1NsmDay {
  day: string;
  partial: boolean;
  blocks: number;
  fees: V1Amount | null;
  /** 60% of each block's fees, floor-rounded per block (ZIP 235). */
  toNsm: V1Amount | null;
  toMiners: V1Amount | null;
  /** The scheduled subsidy the day's blocks issued, funding streams included. */
  issued: V1Amount | null;
  /** `issued` less `toNsm`: new ZEC the day added to circulation, net of ZIP 235's removal. */
  issuedNetOfNsm: V1Amount | null;
  /** The day's stored close; null for today, which has none yet. */
  usdClose: number | null;
}

export interface V1Nsm {
  query: { window: V1MiningWindowKey };
  coverage: { status: "complete" | "partial"; notes: string[] };
  source: { name: string; url: string };
  basis: string;
  data: {
    activationHeight: number;
    activationDay: string | null;
    feeSplitPct: { nsm: number; miners: number };
    /** The node's NSM balance now; null when the node could not be read. */
    balance: {
      height: number;
      amount: V1Amount | null;
      /** The unclaimed miner subsidy since genesis, carried into the NSM at NU7. */
      carriedIn: V1Amount | null;
      /** The balance less what it carried in: every block's fee share since NU7. */
      fromFees: V1Amount | null;
    } | null;
    window: {
      key: V1MiningWindowKey;
      fromDay: string;
      toDay: string;
      /** The window opens before NU7: it is summed from activation. */
      sinceActivation: boolean;
      blocks: number;
      fees: V1Amount | null;
      toNsm: V1Amount | null;
      toMiners: V1Amount | null;
      issued: V1Amount | null;
      issuedNetOfNsm: V1Amount | null;
      toNsmValueUsd: V1ValueUsd | null;
      toMinersValueUsd: V1ValueUsd | null;
    } | null;
    /** The window's days, oldest first, today last. */
    days: V1NsmDay[];
  };
  unknowns: V1Unknowns;
  asOf: number;
}

/** One group's block ages over a day or a window: `/v1/analytics/mining-pools/arrival`. */
export interface V1BlockArrivalCell {
  /** `all`, a reviewed mining pool id, or `unattributed`. */
  group: string;
  name: string;
  /** Every block the group mined in the span. */
  blocks: number;
  /** Stamped by our follower within `lateSeconds`: what the percentiles are over. */
  measured: number;
  /** Stored past `lateSeconds`: our outage, left out of the percentiles. */
  late: number;
  /** Blocks with no stamp of ours (before recording, or written by the backfiller). */
  unstamped: number;
  /** Nearest-rank, whole seconds; may be negative. Null below `minBlocks` measured. */
  p50Seconds: number | null;
  p90Seconds: number | null;
}

export type V1BlockArrivalWindowKey = "7d" | "30d" | "90d";

export interface V1BlockArrival {
  query: { window: V1BlockArrivalWindowKey };
  coverage: { status: "complete" | "partial"; notes: string[] };
  source: { name: string; url: string };
  basis: string;
  data: {
    /** The first UTC day with a stamped block; nothing earlier exists. */
    recordingSince: string | null;
    lateSeconds: number;
    minBlocks: number;
    /** The window's blocks taken whole: a window's median is never derived from its days'. */
    window: {
      key: V1BlockArrivalWindowKey;
      fromDay: string;
      toDay: string;
      /** Unix seconds the window was computed; when `toDay` is not today it has gone stale. */
      computedAt: number;
      groups: V1BlockArrivalCell[];
    } | null;
    /** Each UTC day of the window, oldest first; the running day says `partial`. */
    days: { day: string; partial: boolean; groups: V1BlockArrivalCell[] }[];
  };
  unknowns?: V1Unknowns;
  asOf: number;
}
