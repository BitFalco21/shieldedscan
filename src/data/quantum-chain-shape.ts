import {
  QUANTUM_CHAIN_PARTS,
  type QuantumChainAnalytics,
  type QuantumKeyPart,
  type QuantumKeyShareDay,
  type QuantumKeyStatus,
  type QuantumPostQuantum,
  type QuantumSpendCost,
  type QuantumSpendMedians,
} from "@/domain/quantum-chain";

export type { QuantumChainAnalytics };

/**
 * Shape checks for `/chain/analytics/quantum`: a tripwire for version skew, as for every route the
 * adapter reads, not validation against a hostile source. A part may be null; a part that is
 * present must be whole.
 */

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const numOrNull = (v: unknown) => v === null || num(v);
const obj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

function isPart(v: unknown): v is QuantumKeyPart {
  return obj(v) && num(v.zat) && numOrNull(v.addresses);
}

function isKeyStatus(v: unknown): v is QuantumKeyStatus {
  return (
    obj(v) &&
    num(v.height) &&
    num(v.timestamp) &&
    num(v.transparentPoolZat) &&
    isPart(v.keyOnChain) &&
    isPart(v.neverSpent) &&
    isPart(v.otherScripts) &&
    isPart(v.postQuantum)
  );
}

function isDay(v: unknown): v is QuantumKeyShareDay {
  return (
    obj(v) &&
    typeof v.day === "string" &&
    num(v.height) &&
    num(v.keyOnChainZat) &&
    num(v.transparentPoolZat)
  );
}

function isPostQuantum(v: unknown): v is QuantumPostQuantum {
  return (
    obj(v) &&
    num(v.height) &&
    num(v.timestamp) &&
    num(v.balanceZat) &&
    num(v.fundedAddresses) &&
    num(v.spends) &&
    num(v.nu8Height) &&
    num(v.nu8Timestamp) &&
    (v.grain === "hour" || v.grain === "day") &&
    Array.isArray(v.points) &&
    v.points.every((p) => obj(p) && num(p.at) && num(p.balanceZat))
  );
}

function isMedians(v: unknown): v is QuantumSpendMedians {
  return obj(v) && num(v.spends) && numOrNull(v.medianBytes) && numOrNull(v.medianFeeZat);
}

function isSpendCost(v: unknown): v is QuantumSpendCost {
  return (
    obj(v) &&
    num(v.fromHeight) &&
    num(v.toHeight) &&
    (v.window === "since-nu8" || v.window === "trailing-30-days") &&
    isMedians(v.postQuantum) &&
    isMedians(v.legacy) &&
    num(v.transactions) &&
    num(v.postQuantumTransactions) &&
    num(v.bytes) &&
    num(v.postQuantumBytes) &&
    num(v.computedAt)
  );
}

const PARTS: readonly string[] = QUANTUM_CHAIN_PARTS;

export function isQuantumChainAnalytics(v: unknown): v is QuantumChainAnalytics {
  return (
    obj(v) &&
    // Absent from an API older than the field: no part known to have failed.
    (v.failed === undefined ||
      (Array.isArray(v.failed) && v.failed.every((p) => PARTS.includes(p as string)))) &&
    (v.kept === undefined ||
      (Array.isArray(v.kept) && v.kept.every((p) => PARTS.includes(p as string)))) &&
    (v.keyStatus === null || isKeyStatus(v.keyStatus)) &&
    (v.keyShareHistory === null ||
      (Array.isArray(v.keyShareHistory) && v.keyShareHistory.every(isDay))) &&
    (v.postQuantum === null || isPostQuantum(v.postQuantum)) &&
    (v.spendCost === null || isSpendCost(v.spendCost))
  );
}
