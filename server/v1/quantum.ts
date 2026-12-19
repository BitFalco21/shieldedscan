import { Hono } from "hono";
import type { Pool } from "pg";
import {
  daysSinceNu8,
  spendSizeMultiple,
  type QuantumChainAnalytics,
  type QuantumChainPart,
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
  "keyStatus splits the transparent pool at one block into four parts that add up to the node's transparent pool to the zatoshi: addresses that have spent (a transparent spend puts the public key on chain; for a P2SH address, the key or the script), addresses never spent from (no spend has shown their key), other scripts with no address (bare keys and multisig carry the key in the script itself, so it is on chain by construction; OP_RETURN holds nothing spendable) and post-quantum outputs. keyOnChain is a floor: a spend of exactly zero is not seen. Counted by address, not by owner. keyShareHistory is the key-on-chain share at the last read of each UTC day, recorded from its first day, with no row for a day not read; nothing before it is reconstructed. postQuantum is read from the index at its tip; daysSinceNu8 counts NU8's activation day (nu8Timestamp) as day 1; points[].at is a bucket's start and balance the balance at its close, hourly while NU8 is under 14 days old and daily after. spendCost compares non-coinbase transparent transactions with one input and one or two outputs, split by whether the input is post-quantum, over blocks fromHeight to toHeight (since NU8 while that is under 30 days, the trailing 30 days after), as computed at computedAt.";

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
    points: { day: string; height: number; keyOnChainShare: Share | null }[] | null;
  };
  postQuantum: {
    height: number;
    timestamp: number;
    balance: { zat: number; zec: string };
    fundedAddresses: number;
    spends: number;
    nu8Height: number;
    nu8Timestamp: number;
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
    nu8Timestamp: p.nu8Timestamp,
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
  unknowns: Record<string, "unmeasured" | "nonexistent">;
  notes: string[];
} {
  const unknowns: Record<string, "unmeasured" | "nonexistent"> = {};
  const notes: string[] = [];
  const failed = new Set(read.failed ?? []);
  const KEPT_NAMES: Record<QuantumChainPart, string> = {
    keyStatus: "The key split",
    keyShareHistory: "The daily record",
    postQuantum: "The post-quantum coins",
    spendCost: "The spend cost",
  };
  for (const part of read.kept ?? []) {
    notes.push(
      `${KEPT_NAMES[part]} could not be read just now; an earlier read is shown, at its own block.`,
    );
  }
  /** Why a part is null: a read that failed just now, or nothing stored yet. */
  const missing = (part: QuantumChainPart, key: string, what: string, empty: string) => {
    unknowns[key] = "unmeasured";
    notes.push(failed.has(part) ? `${what} could not be read just now.` : empty);
  };
  if (read.keyStatus === null) {
    missing(
      "keyStatus",
      "data.keyStatus",
      "The key split",
      "The key split has not been computed yet.",
    );
  } else {
    // Bare keys, multisig and OP_RETURN outputs have no address to count.
    unknowns["data.keyStatus.otherScripts.addresses"] = "nonexistent";
  }
  if (read.keyShareHistory === null) {
    missing("keyShareHistory", "data.keyShareHistory.points", "The daily record", "");
    unknowns["data.keyShareHistory.recordingFrom"] = "unmeasured";
  } else if (read.keyShareHistory.length === 0) {
    unknowns["data.keyShareHistory.recordingFrom"] = "nonexistent";
    notes.push("No day has been recorded yet.");
  }
  if (read.postQuantum === null) {
    missing(
      "postQuantum",
      "data.postQuantum",
      "The post-quantum coins",
      "The index has not reached NU8's block yet.",
    );
  }
  if (read.spendCost === null) {
    missing(
      "spendCost",
      "data.spendCost",
      "The spend cost",
      "The spend cost has not been computed yet.",
    );
  } else {
    for (const side of ["postQuantum", "legacy"] as const) {
      const m = read.spendCost[side];
      // No spend of that kind in the window: there is no median to state. A sample whose fees are
      // all unknown is a figure we could not measure.
      const none = m.spends === 0 ? "nonexistent" : "unmeasured";
      if (m.medianBytes === null) unknowns[`data.spendCost.${side}.medianBytes`] = none;
      if (m.medianFeeZat === null) unknowns[`data.spendCost.${side}.medianFee`] = none;
    }
    if (spendSizeMultiple(read.spendCost) === null) {
      unknowns["data.spendCost.sizeMultiple"] =
        read.spendCost.postQuantum.spends === 0 || read.spendCost.legacy.spends === 0
          ? "nonexistent"
          : "unmeasured";
    }
  }
  const out = notes.filter((n) => n !== "");
  return {
    data: {
      keyStatus: read.keyStatus === null ? null : wireKeyStatus(read.keyStatus),
      keyShareHistory: {
        recordingFrom: read.keyShareHistory?.[0]?.day ?? null,
        points:
          read.keyShareHistory?.map((d) => ({
            day: d.day,
            height: d.height,
            keyOnChainShare: share(d.keyOnChainZat, d.transparentPoolZat),
          })) ?? null,
      },
      postQuantum: read.postQuantum === null ? null : wirePostQuantum(read.postQuantum),
      spendCost: read.spendCost === null ? null : wireSpendCost(read.spendCost),
    },
    unknowns,
    notes: out,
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
