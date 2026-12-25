import { createHmac } from "node:crypto";

/**
 * A stable id for a node, so the topology is drawable and a list row is addressable without
 * publishing an address. Twelve hex characters over ~2,000 nodes leaves collisions at ~1e-8.
 *
 * Keyed with the service's own token, which every API container shares and no reader has. An
 * unkeyed hash would publish the address: there are only 2^32 IPv4 addresses to try. Rotating the
 * token changes every id.
 */
export function anonId(host: string, port: number): string {
  return createHmac("sha256", process.env.EXPLORER_API_TOKEN ?? "")
    .update(`netmap:${host}:${port}`)
    .digest("hex")
    .slice(0, 12);
}

/** A public /24 cluster label — the derived form of an IPv4 (`192.42.116.x`). Never the host. */
export function subnet24(host: string): string | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  return `${parts[0]}.${parts[1]}.${parts[2]}.x`;
}
