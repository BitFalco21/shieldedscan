import type { NetTopology } from "@/domain";
import { hash01, hubGraph, settleHubs } from "./settle-hubs";

/**
 * The sky's geometry: the whole known network in three dimensions.
 *
 * Answering nodes are hubs, settled by a force layout over the advertisements between them.
 * Every address that never answered hangs off the hubs that advertised it, pushed outward —
 * so one hub's advertisements read as rays from it, and an address many hubs know sits near
 * the middle. Nothing here is a connection: every line the sky draws means "told us about".
 *
 * Pure and deterministic: the same payload yields the same picture on every screen and every
 * visit, so a reader can point at a hub and find it again. Randomness comes from a hash of each
 * id, never from `Math.random`, and the layout settles once — nothing animates on its own.
 * Settling the hubs is the slow part and lives in `settle-hubs.ts`.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface SkyLayout {
  /** One per `topology.hubs`, inside a sphere of radius `HUB_RADIUS`. */
  hubs: Vec3[];
  /** One per `topology.ghosts` (empty when the payload carries none). */
  ghosts: Vec3[];
}

/** The whole layout in one call, on the calling thread. */
export function layoutSky(topology: NetTopology): SkyLayout {
  return skyFromHubs(topology, settleHubs(hubGraph(topology)));
}

/** The settled hubs (x, y, z triples from `settleHubs`), with every other address hung off them. */
export function skyFromHubs(topology: NetTopology, settled: Float64Array): SkyLayout {
  const n = topology.hubs.length;
  const hubs: Vec3[] = topology.hubs.map((_, i) => ({
    x: settled[i * 3]!,
    y: settled[i * 3 + 1]!,
    z: settled[i * 3 + 2]!,
  }));

  const ghosts: Vec3[] = (topology.ghosts ?? []).map((g) => {
    const advertisers = g.by.filter((i) => i < n);
    if (advertisers.length === 0) {
      // Advertised by nobody the payload carries: on the sphere, by its hash alone.
      const [dx, dy, dz] = hashedDirection(g.id);
      return { x: dx * 1.2, y: dy * 1.2, z: dz * 1.2 };
    }
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const i of advertisers) {
      cx += hubs[i]!.x;
      cy += hubs[i]!.y;
      cz += hubs[i]!.z;
    }
    cx /= advertisers.length;
    cy /= advertisers.length;
    cz /= advertisers.length;
    const len = Math.hypot(cx, cy, cz) || 0.001;
    const dir = [cx / len, cy / len, cz / len];
    // 0 = one hub knows it (a ray from that hub), → 1 = everyone does (the middle).
    const known = 1 - Math.exp(-advertisers.length / 5);
    const reach = 0.36 + (1 - known) * (0.5 + hash01(g.id, 1) * 0.6);
    const rnd = hashedDirection(g.id);
    const cone = 0.25 * (1 - known);
    const d = [0, 1, 2].map((k) => dir[k]! * (1 - known) + rnd[k]! * (known + cone));
    const dl = Math.hypot(d[0]!, d[1]!, d[2]!) || 1;
    return {
      x: cx * 0.25 + (d[0]! / dl) * reach,
      y: cy * 0.25 + (d[1]! / dl) * reach,
      z: cz * 0.25 + (d[2]! / dl) * reach,
    };
  });

  return { hubs, ghosts };
}

/** A unit vector on the sphere chosen by the id's hash — the same one every time. */
function hashedDirection(id: string): [number, number, number] {
  const th = hash01(id, 3) * Math.PI * 2;
  const ph = Math.acos(2 * hash01(id, 5) - 1);
  return [Math.sin(ph) * Math.cos(th), Math.sin(ph) * Math.sin(th), Math.cos(ph)];
}
