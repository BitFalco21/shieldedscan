import type { NetTopology } from "@/domain";

/**
 * The heavy half of the sky's layout: where the hubs come to rest. Its cost grows with the square of
 * the hub count, so it runs in a worker (`settle-hubs.worker.ts`) and stays free of anything but
 * arithmetic on typed arrays.
 */

/** The hubs' sphere; the not-answering addresses reach past it, out to about 1.5. */
export const HUB_RADIUS = 0.42;
const ITERATIONS = 700;
const LINK_LENGTH = 120;

/** What the settling reads, flat so it can be handed to a worker without copying objects. */
export interface HubGraph {
  ids: string[];
  /** Index pairs into `ids`: a, b, a, b… */
  links: Int32Array;
}

/** FNV-1a of `str` salted, folded to [0, 1). The sky's only source of variation. */
export function hash01(str: string, salt: number): number {
  let h = (2166136261 ^ salt) >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h % 10000) / 10000;
}

export function hubGraph(topology: NetTopology): HubGraph {
  const n = topology.hubs.length;
  const kept = topology.hubEdges.filter(([a, b]) => a < n && b < n && a !== b);
  const links = new Int32Array(kept.length * 2);
  kept.forEach(([a, b], i) => links.set([a, b], i * 2));
  return { ids: topology.hubs.map((hub) => hub.id), links };
}

/** Resting positions as x, y, z triples, scaled so the outermost hub is at `HUB_RADIUS`. */
export function settleHubs({ ids, links }: HubGraph): Float64Array {
  const n = ids.length;
  const at = new Float64Array(n * 3);
  const speed = new Float64Array(n * 3);
  ids.forEach((id, i) => {
    const r = 60 + 4 * i;
    at[i * 3] = Math.cos(2.4 * i) * r;
    at[i * 3 + 1] = Math.sin(2.4 * i) * r;
    at[i * 3 + 2] = (hash01(id, 7) * 2 - 1) * r * 0.7;
  });
  // How many times each pair is linked, so a pair's push and pull share one distance.
  const pull = new Uint16Array(n * n);
  for (let k = 0; k < links.length; k += 2) {
    const [a, b] = [links[k]!, links[k + 1]!];
    pull[Math.min(a, b) * n + Math.max(a, b)]! += 1;
  }

  for (let it = 0; it < ITERATIONS; it += 1) {
    const T = 1 - it / ITERATIONS;
    const step = 0.9 * T * T + 0.02;
    for (let i = 0; i < n; i += 1) {
      const [x, y, z] = [at[i * 3]!, at[i * 3 + 1]!, at[i * 3 + 2]!];
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (let j = i + 1; j < n; j += 1) {
        const b = j * 3;
        const dx = at[b]! - x;
        const dy = at[b + 1]! - y;
        const dz = at[b + 2]! - z;
        const d2 = dx * dx + dy * dy + dz * dz;
        // sqrt, not hypot: hypot guards against overflow these sizes never reach, at many times the cost.
        const d = Math.sqrt(d2) || 0.1;
        // Pushed apart by distance, harder when nearly touching, and drawn together per link.
        let force = (LINK_LENGTH * LINK_LENGTH * 1.4) / (d * d);
        if (d < 40) force += (40 - d) * 0.5;
        force = force / d - pull[i * n + j]! * (d - LINK_LENGTH) * 0.0025;
        sx -= dx * force;
        sy -= dy * force;
        sz -= dz * force;
        speed[b]! += dx * force;
        speed[b + 1]! += dy * force;
        speed[b + 2]! += dz * force;
      }
      speed[i * 3]! += sx;
      speed[i * 3 + 1]! += sy;
      speed[i * 3 + 2]! += sz;
    }
    for (let k = 0; k < at.length; k += 1) {
      const v = speed[k]! - at[k]! * 0.004;
      at[k]! += clamp25(v * step);
      speed[k] = v * 0.35;
    }
  }

  let outermost = 1e-9;
  for (let k = 0; k < at.length; k += 3) {
    outermost = Math.max(outermost, Math.hypot(at[k]!, at[k + 1]!, at[k + 2]!));
  }
  return at.map((v) => (v / outermost) * HUB_RADIUS);
}

function clamp25(v: number): number {
  return Math.max(-25, Math.min(25, v));
}
