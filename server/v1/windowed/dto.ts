/**
 * The windowed analytics' wire types.
 *
 * Imports NOTHING, for the reason `server/v1/dto.ts` does: a contract a third party codes
 * against must not change because a domain type was renamed. `map.ts` is the one place domain
 * values become these shapes.
 *
 * Conventions every shape here follows (the reference is `/api-docs`):
 * every ZEC amount travels as an integer `…Zat` beside an exact decimal-string `…Zec`; fiat is a
 * decimal string valued at each day's own close; no key is ever omitted, and a null that needs
 * explaining carries its reason in `unknowns`.
 */

export type AnalyticsInterval = "none" | "day" | "month";
export type AnalyticsPool = "sprout" | "sapling" | "orchard" | "ironwood";
export type AnalyticsCoverageStatus = "complete" | "partial" | "floor";

export interface AnalyticsWindow {
  from: string;
  to: string;
  /** Always true: `to` is the first day NOT included. */
  toExclusive: true;
  fromTimestamp: number;
  toTimestamp: number;
  /** First and last block inside the window; null when the window holds no block. */
  fromHeight: number | null;
  toHeight: number | null;
}

export interface AnalyticsEnvelope<Q, D> {
  /** The parameters as applied, after normalisation. */
  query: Q;
  window: AnalyticsWindow;
  indexed: { height: number; timestamp: number; time: string };
  coverage: { status: AnalyticsCoverageStatus; notes: string[] };
  source: { name: "ShieldedScan"; url: string };
  /** What one unit of the answer counts, where the endpoint offers more than one. */
  basis?: string;
  asOf: number;
  data: D;
  unknowns: Record<string, "shielded" | "unmeasured" | "omitted" | "nonexistent" | "indeterminate">;
}

export interface AnalyticsAmount {
  amountZat: number;
  amountZec: string;
}

export interface AnalyticsShare {
  pct: number | null;
  numerator: number;
  denominator: number;
}

// ----------------------------------------------------------------------------- /activity

export interface ActivityQuery {
  from: string;
  to: string;
  interval: AnalyticsInterval;
  minZec: string | null;
  minFiat: string | null;
  currency: string;
}

export interface ActivityBucket {
  /** First UTC day of the bucket. Absent on the window totals. */
  periodStart?: string;
  blocks: number;
  transactions: {
    total: number;
    byKind: { transparent: number; mixed: number; fullyShielded: number };
    mixedByDirection: { shielding: number; unshielding: number; indeterminate: number };
    /** A null count was not measured; `unknowns` names it. */
    byPool: {
      sprout: number | null;
      sapling: number | null;
      orchard: number | null;
      ironwood: number | null;
      /** Window totals only, and null above the exact-count range (see `unknowns`). */
      transparentOnly?: number | null;
    };
  };
  fullyShieldedShare: AnalyticsShare;
  fees: { feeZat: number; feeZec: string; blocksCovered: number; blocks: number };
  /** Present only when a value floor was asked for. */
  overFloor?: { shielding: number; unshielding: number; priced: number; considered: number };
}

export interface ActivityData {
  interval: AnalyticsInterval;
  totals: ActivityBucket;
  buckets: ActivityBucket[];
}

// ------------------------------------------------------------------------ /shielding-flow

export interface ShieldingFlowQuery {
  from: string;
  to: string;
  interval: AnalyticsInterval;
  pool: AnalyticsPool[];
}

export interface PoolFlow {
  shielded: AnalyticsAmount & { txs: number };
  unshielded: AnalyticsAmount & { txs: number };
  netZat: number;
  netZec: string;
  coinbase: AnalyticsAmount & { txs: number };
}

export interface ShieldingFlowBucket {
  periodStart?: string;
  pools: Partial<Record<AnalyticsPool, PoolFlow>>;
  unattributed: { txs: number; magnitudeZat: number; magnitudeZec: string };
}

export interface ShieldingFlowData {
  interval: AnalyticsInterval;
  totals: ShieldingFlowBucket;
  buckets: ShieldingFlowBucket[];
}

/** The same endpoint with `basis=transaction`. The default basis never echoes the parameter. */
export interface TransactionFlowQuery {
  from: string;
  to: string;
  interval: AnalyticsInterval;
  basis: "transaction";
}

/** A null amount was not counted, or is too large to state exactly; `unknowns` says which. */
export interface TransactionFlowBucket {
  periodStart?: string;
  /** Days of the period whose transactions are in these totals. */
  daysCounted: number;
  shielded: AnalyticsAmount | null;
  unshielded: AnalyticsAmount | null;
  netZat: number | null;
  netZec: string | null;
}

export interface TransactionFlowData {
  interval: AnalyticsInterval;
  /** The last block in these figures. `indexed.height` is the tip, which the day tables trail. */
  coveredThroughHeight: number | null;
  totals: TransactionFlowBucket;
  buckets: TransactionFlowBucket[];
}

// ---------------------------------------------------------------------------- /migrations

export interface MigrationsQuery {
  from: string;
  to: string;
  interval: AnalyticsInterval;
  source: string | null;
  destination: string | null;
  currency: string;
}

export interface MigrationCell extends AnalyticsAmount {
  source: string;
  destination: string;
  txs: number;
  value: { currency: string; amount: string | null; pricedTxs: number };
}

export interface MigrationsData {
  interval: AnalyticsInterval;
  totals: MigrationCell[];
  buckets: { periodStart: string; cells: MigrationCell[] }[];
}

// ---------------------------------------------------------------------------- /crosschain

export type CrossChainGroupKey = "none" | "chain" | "protocol" | "day" | "month" | "token";

export interface CrossChainQuery {
  from: string;
  to: string;
  groupBy: CrossChainGroupKey;
  direction: "in" | "out" | null;
  chain: string[];
  protocol: string | null;
  minZec: string | null;
  minUsd: string | null;
}

export interface CrossChainSide extends AnalyticsAmount {
  transfers: number;
  usdAtSwap: string;
  usdPricedTransfers: number;
}

/** What a `token` group is: the counterpart token on its chain. */
export interface CrossChainTokenDto {
  chain: string;
  /**
   * The token's ticker; null when the venue named it only by contract (`unknowns` says
   * `unmeasured`). Never the chain's coin in its place: a token on Solana is not SOL.
   */
  asset: string | null;
  /** A wrapped claim (Maya's synthetic ZEC, ZEC bridged to Solana) rather than the asset itself. */
  wrapped: boolean;
  kind: "native" | "stable" | "token" | "unidentified";
}

export interface CrossChainGroupDto {
  key: string;
  /** On `groupBy=token` only; every other grouping's key is the whole answer. */
  token?: CrossChainTokenDto;
  in: CrossChainSide;
  out: CrossChainSide;
}

export interface CrossChainData {
  groupBy: CrossChainGroupKey;
  totals: { in: CrossChainSide; out: CrossChainSide };
  groups: CrossChainGroupDto[];
  /**
   * The first and last transfer counted (unix seconds), which can sit well inside the window: the
   * protocols' records begin years after Zcash's. Null, with `unknowns`, when none matched.
   */
  firstAt: number | null;
  lastAt: number | null;
}
