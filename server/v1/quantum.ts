import { Hono } from "hono";
import type { Pool } from "pg";
import {
  daysSinceNu8,
  keyShareDayPct,
  spendSizeMultiple,
  type QuantumChainAnalytics,
  type QuantumKeyStatus,
  type QuantumPostQuantum,
  type QuantumSpendCost,
  type QuantumSpendMedians,
} from "@/domain/quantum-chain";
import { nu8Height } from "@/domain/consensus";
import { MAINNET_SITE_URL as SITE } from "@/lib/network";
import { CHAIN_NETWORK } from "../chain-network";
import { cachedQuantumChainAnalytics } from "../quantum";
import { amount } from "./format";
import { routeGroupErrors, setCache } from "./http";
import { rejectUnknown } from "./params";

/**
 * `/v1/analytics/quantum`: what the chain says about quantum readiness. The transparent pool split
 * by whether the public key behind it is on chain (with the share recorded each day), the
 * post-quantum coins since NU8, and what a post-quantum spend costs against a legacy one.
 */

export const V1_QUANTUM_PATH = "/v1/analytics/quantum";

export const QUANTUM_BASIS =
  "keyStatus splits the transparent pool at one block into four parts that add up to the node's transparent pool to the zatoshi: addresses that have spent before (a transparent spend puts the public key on chain; for a P2SH address, the key or the script), addresses never spent from (only a hash of the key is on chain), outputs with no address (bare public keys, multisig, OP_RETURN) and post-quantum outputs. keyOnChain is a floor: a spend of exactly zero is not seen. Counted by address, not by owner. keyShareHistory is the key-on-chain share at the last read of each UTC day, recorded from its first day; nothing before it is reconstructed. postQuantum is read from the index at its tip: hourly balance steps while NU8 is under 14 days old, daily closes after. spendCost compares non-coinbase transparent transactions with one input and one or two outputs, split by whether the input is post-quantum, since NU8 while that is under 30 days and over the trailing 30 days after.";

type Share = { pct: number; numerator: number; denominator: number };

const share = (numerator: number, denominator: number): Share | null =>
  denominator <= 0
    ? null
    : { pct: Math.round((numerator / denominator) * 1_000_000) / 10_000, numerator, denominator };

export interface V1QuantumPart {
  value: { zat: number; zec: string };
  share: Share | null;
  addresses: number | null;
}

export interface V1QuantumKeyStatus {
  height: number;
  timestamp: number;
  transparentPool: { zat: number; zec: string };
  keyOnChain: V1QuantumPart;
  neverSpent: V1QuantumPart;
  otherScripts: V1QuantumPart;
  postQuantum: V1QuantumPart;
}

export interface V1QuantumSpendMedians {
  spends: number;
  medianBytes: number | null;
  medianFee: { zat: number; zec: string } | null;
}

export interface V1QuantumData {
  keyStatus: V1QuantumKeyStatus | null;
  keyShareHistory: {
    recordingFrom: string | null;
    points: { day: string; height: number; keyOnChainPct: number | null }[];
  };
  postQuantum: {
    height: number;
    timestamp: number;
    balance: { zat: number; zec: string };
    fundedAddresses: number;
    spends: number;
    nu8Height: number;
    daysSinceNu8: number;
    grain: "hour" | "day";
    points: { at: number; balance: { zat: number; zec: string } }[];
  } | null;
  spendCost: {
    fromHeight: number;
    toHeight: number;
    window: "since-nu8" | "trailing-30-days";
    computedAt: number;
    postQuantum: V1QuantumSpendMedians;
    legacy: V1QuantumSpendMedians;
    sizeMultiple: number | null;
    transactions: Share | null;
    bytes: Share | null;
  } | null;
}

function wireKeyStatus(s: QuantumKeyStatus): V1QuantumKeyStatus {
  const part = (p: QuantumKeyStatus["keyOnChain"]): V1QuantumPart => ({
    value: amount(p.zat),
    share: share(p.zat, s.transparentPoolZat),
    addresses: p.addresses,
  });
  return {
    height: s.height,
    timestamp: s.timestamp,
    transparentPool: amount(s.transparentPoolZat),
    keyOnChain: part(s.keyOnChain),
    neverSpent: part(s.neverSpent),
    otherScripts: part(s.otherScripts),
    postQuantum: part(s.postQuantum),
  };
}

function wirePostQuantum(p: QuantumPostQuantum): V1QuantumData["postQuantum"] {
  return {
    height: p.height,
    timestamp: p.timestamp,
    balance: amount(p.balanceZat),
    fundedAddresses: p.fundedAddresses,
    spends: p.spends,
    nu8Height: p.nu8Height,
    daysSinceNu8: daysSinceNu8(p.nu8Timestamp, p.timestamp),
    grain: p.grain,
    points: p.points.map((x) => ({ at: x.at, balance: amount(x.balanceZat) })),
  };
}

const wireMedians = (m: QuantumSpendMedians): V1QuantumSpendMedians => ({
  spends: m.spends,
  medianBytes: m.medianBytes,
  medianFee: m.medianFeeZat === null ? null : amount(m.medianFeeZat),
});

function wireSpendCost(c: QuantumSpendCost): V1QuantumData["spendCost"] {
  const multiple = spendSizeMultiple(c);
  return {
    fromHeight: c.fromHeight,
    toHeight: c.toHeight,
    window: c.window,
    computedAt: c.computedAt,
    postQuantum: wireMedians(c.postQuantum),
    legacy: wireMedians(c.legacy),
    sizeMultiple: multiple === null ? null : Math.round(multiple * 10) / 10,
    transactions: share(c.postQuantumTransactions, c.transactions),
    bytes: share(c.postQuantumBytes, c.bytes),
  };
}

/** The pure step from the read to the wire, so the contract is tested without a database. */
export function buildQuantum(read: QuantumChainAnalytics): {
  data: V1QuantumData;
  unknowns: Record<string, "unmeasured">;
  notes: string[];
} {
  const unknowns: Record<string, "unmeasured"> = {};
  const notes: string[] = [];
  if (read.keyStatus === null) {
    unknowns["data.keyStatus"] = "unmeasured";
    notes.push("The key split has not been computed yet.");
  }
  if (read.postQuantum === null) unknowns["data.postQuantum"] = "unmeasured";
  if (read.spendCost === null) {
    unknowns["data.spendCost"] = "unmeasured";
    notes.push("The spend cost has not been computed yet.");
  } else {
    if (read.spendCost.postQuantum.medianBytes === null)
      unknowns["data.spendCost.postQuantum.medianBytes"] = "unmeasured";
    if (read.spendCost.legacy.medianBytes === null)
      unknowns["data.spendCost.legacy.medianBytes"] = "unmeasured";
  }
  return {
    data: {
      keyStatus: read.keyStatus === null ? null : wireKeyStatus(read.keyStatus),
      keyShareHistory: {
        recordingFrom: read.keyShareHistory[0]?.day ?? null,
        points: read.keyShareHistory.map((d) => {
          const pct = keyShareDayPct(d);
          return {
            day: d.day,
            height: d.height,
            keyOnChainPct: pct === null ? null : Math.round(pct * 100) / 100,
          };
        }),
      },
      postQuantum: read.postQuantum === null ? null : wirePostQuantum(read.postQuantum),
      spendCost: read.spendCost === null ? null : wireSpendCost(read.spendCost),
    },
    unknowns,
    notes,
  };
}

export interface V1QuantumDeps {
  pool: Pool;
  now?: () => number;
  /** Injectable so the HTTP contract is testable without a database. */
  load?: () => Promise<QuantumChainAnalytics>;
}

export function v1QuantumRoutes(deps: V1QuantumDeps): Hono {
  const app = new Hono();
  const now = deps.now ?? Date.now;
  const load =
    deps.load ?? (() => cachedQuantumChainAnalytics(deps.pool, nu8Height(CHAIN_NETWORK)));

  app.onError(routeGroupErrors("the chain index could not answer just now; retry shortly"));

  app.get(V1_QUANTUM_PATH, async (c) => {
    rejectUnknown(c.req.query(), []);
    const built = buildQuantum(await load());
    setCache(c, "series");
    return c.json({
      query: {},
      coverage: {
        status: built.notes.length === 0 ? ("complete" as const) : ("partial" as const),
        notes: built.notes,
      },
      source: { name: "ShieldedScan", url: `${SITE}/api-docs#analytics-quantum` },
      basis: QUANTUM_BASIS,
      data: built.data,
      unknowns: built.unknowns,
      asOf: Math.floor(now() / 1000),
    });
  });

  return app;
}
