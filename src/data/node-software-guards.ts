import type { BlockMarks, MarkCounts, NetPeerSoftware, NodeSoftwareProfile } from "@/domain";
import { isFiniteNumber, isFiniteOrNull } from "@/lib/finite";

/**
 * Shape checks for the per-client node pages' three reads. Version-skew tripwires against our
 * own API, like every guard here, not validation against a hostile source.
 */

const isCount = (n: unknown): boolean => isFiniteNumber(n) && n >= 0;
const isStringOrNull = (v: unknown): boolean => v === null || typeof v === "string";

const isMarkCounts = (c: unknown): boolean => {
  if (typeof c !== "object" || c === null) return false;
  const o = c as Partial<MarkCounts>;
  return isCount(o.blocks) && isCount(o.zakura) && isCount(o.zebra) && isCount(o.none);
};

/** One client's answering nodes, for the client asked for. */
export function isNodeSoftwareProfile(b: unknown, client: string): b is NodeSoftwareProfile {
  if (typeof b !== "object" || b === null) return false;
  const o = b as Partial<NodeSoftwareProfile>;
  const h = o.hosting;
  return (
    o.basis === "floor" &&
    o.client === client &&
    isCount(o.windowSeconds) &&
    isCount(o.answering) &&
    isCount(o.nodes) &&
    isCount(o.behindTipBlocks) &&
    isFiniteNumber(o.asOf) &&
    Array.isArray(o.releases) &&
    o.releases.every(
      (r) =>
        isStringOrNull(r.version) &&
        isCount(r.nodes) &&
        isCount(r.behindTip) &&
        isCount(r.tipUnknown),
    ) &&
    Array.isArray(o.history) &&
    o.history.every(
      (d) =>
        typeof d.day === "string" &&
        isCount(d.nodes) &&
        Array.isArray(d.releases) &&
        d.releases.every((r) => isStringOrNull(r.version) && isCount(r.nodes)),
    ) &&
    typeof h === "object" &&
    h !== null &&
    isCount(h.minNodes) &&
    isCount(h.other) &&
    isCount(h.otherNetworks) &&
    isCount(h.unknown) &&
    Array.isArray(h.networks) &&
    h.networks.every(
      (n) => isFiniteNumber(n.asn) && typeof n.org === "string" && isCount(n.nodes),
    ) &&
    Array.isArray(o.countries) &&
    o.countries.every((c) => isStringOrNull(c.country) && isCount(c.count))
  );
}

/** The last days' blocks by coinbase mark, and the same week by week. */
export function isBlockMarks(b: unknown): b is BlockMarks {
  if (typeof b !== "object" || b === null) return false;
  const o = b as Partial<BlockMarks>;
  return (
    isCount(o.windowDays) &&
    isCount(o.fromHeight) &&
    isCount(o.toHeight) &&
    isCount(o.tipHeight) &&
    isFiniteOrNull(o.spacingSeconds) &&
    isFiniteNumber(o.asOf) &&
    isMarkCounts(o.totals) &&
    Array.isArray(o.pools) &&
    o.pools.every((p) => typeof p.pool === "string" && isMarkCounts(p)) &&
    Array.isArray(o.weeks) &&
    o.weeks.every(
      (w) =>
        typeof w.weekStart === "string" &&
        isCount(w.fromHeight) &&
        isCount(w.toHeight) &&
        isMarkCounts(w),
    )
  );
}

/** Our node's peers by the software they reported. */
export function isNetPeerSoftware(b: unknown): b is NetPeerSoftware {
  if (typeof b !== "object" || b === null) return false;
  const o = b as Partial<NetPeerSoftware>;
  return (
    o.basis === "ours" &&
    isCount(o.count) &&
    isCount(o.reported) &&
    isFiniteNumber(o.asOf) &&
    Array.isArray(o.releases) &&
    o.releases.every(
      (r) => typeof r.client === "string" && isStringOrNull(r.version) && isCount(r.count),
    )
  );
}
