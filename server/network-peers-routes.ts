import { Hono } from "hono";
import { NET_UNIDENTIFIED_CLIENT, type NetPeerSoftware, type NetPeers } from "@/domain";
import { Cached } from "./cached";
import type { RpcPeerInfo } from "./node-rpc";
import { sanitizeUserAgent } from "./p2p/codec";
import { classifyUserAgent } from "./p2p/user-agent";

/**
 * `GET /chain/network/peers` — how many peers our own node holds, from its `getpeerinfo`.
 *
 * Published with `basis: "ours"` so the page never folds it into a crawled count: the crawler
 * counts nodes that accept inbound connections, while this counts every connection one node holds,
 * mostly inbound ones the crawler cannot see. Peers are reduced to four numbers before
 * serialisation; a peer's address never leaves the box.
 *
 * `GET /chain/network/peers/software` — the same peers by the user agent each reported to our
 * node, classified by the crawler's own `classifyUserAgent`, so a client is named one way on every
 * page. Counts only; one node's view.
 */

export const NETWORK_PEERS_PATH = "/chain/network/peers";
export const NETWORK_PEER_SOFTWARE_PATH = "/chain/network/peers/software";
const CACHE_MS = 30_000;

export interface NetworkPeersDeps {
  rpc: { getPeerInfo(): Promise<RpcPeerInfo[]> };
}

export function summarisePeers(peers: RpcPeerInfo[], now: number): NetPeers {
  const inbound = peers.filter((p) => p.inbound === true).length;
  const pings = peers
    .map((p) => p.pingtime)
    .filter((t): t is number => typeof t === "number" && Number.isFinite(t) && t >= 0)
    .map((t) => Math.round(t * 1000))
    .sort((a, b) => a - b);
  const medianPingMs =
    pings.length === 0
      ? null
      : pings.length % 2 === 1
        ? pings[pings.length >> 1]!
        : Math.round((pings[pings.length / 2 - 1]! + pings[pings.length / 2]!) / 2);
  return {
    basis: "ours",
    count: peers.length,
    inbound,
    outbound: peers.length - inbound,
    medianPingMs,
    asOf: now,
  };
}

/**
 * What a peer's software may be called on the wire: one word of at most 24 characters, letters
 * first, then letters, digits, `_` and `-`. No dot and no colon, so a peer naming itself
 * `/1.2.3.4:x/` or `/a.onion:1/` cannot put an address on a page (the adapter's address guard
 * would refuse the whole payload) and a name cannot carry a link; no space, so it cannot carry a
 * sentence to a reader or to the agent that quotes it.
 */
export const CLIENT_SHAPE = /^[A-Za-z][A-Za-z0-9_-]{0,23}$/;
/**
 * A release as a release is written: a suffix is one word and an optional number (`-rc2`,
 * `-modified`, `-beta.3`), so it cannot carry an address or a host name; anything else is dropped.
 */
export const VERSION_SHAPE = /^\d{1,4}\.\d{1,4}\.\d{1,4}(-[A-Za-z][A-Za-z0-9]{0,11}(\.\d{1,4})?)?$/;
/** The name a peer's agent is counted under when it names itself in no shape we publish. */
export const PEER_OTHER_CLIENT = "Other";

/**
 * Peers by reported software. `subver` is text a stranger chose: it is sanitised as the crawler
 * sanitises a handshake's user agent, then the name and the version must each pass a strict shape
 * or are not published. A peer with no `subver`, or one that classifies to no client, is counted
 * in `count` and not in `reported`: an unreported agent is not a client.
 */
export function summarisePeerSoftware(peers: RpcPeerInfo[], now: number): NetPeerSoftware {
  const groups = new Map<string, { client: string; version: string | null; count: number }>();
  let reported = 0;
  for (const p of peers) {
    const raw = typeof p.subver === "string" ? sanitizeUserAgent(p.subver) : null;
    const classified = classifyUserAgent(raw === "" ? null : raw);
    if (classified.client === null || classified.client === NET_UNIDENTIFIED_CLIENT) continue;
    const shaped = CLIENT_SHAPE.test(classified.client);
    const id = {
      client: shaped ? classified.client : PEER_OTHER_CLIENT,
      version:
        shaped && classified.version !== null && VERSION_SHAPE.test(classified.version)
          ? classified.version
          : null,
    };
    reported += 1;
    const k = JSON.stringify([id.client, id.version]);
    const g = groups.get(k) ?? { client: id.client, version: id.version, count: 0 };
    g.count += 1;
    groups.set(k, g);
  }
  return {
    basis: "ours",
    count: peers.length,
    reported,
    releases: [...groups.values()].sort(
      (a, b) =>
        b.count - a.count ||
        a.client.localeCompare(b.client) ||
        (a.version ?? "").localeCompare(b.version ?? ""),
    ),
    asOf: now,
  };
}

export function networkPeersRoutes(deps: NetworkPeersDeps): Hono {
  const app = new Hono();
  // One `getpeerinfo` read serves both routes, so the two cannot describe different peer tables.
  const raw = new Cached<{ peers: RpcPeerInfo[]; at: number }>(CACHE_MS);
  const read = () =>
    raw.get(async () => ({
      peers: await deps.rpc.getPeerInfo(),
      at: Math.floor(Date.now() / 1000),
    }));
  app.get(NETWORK_PEERS_PATH, async (c) => {
    try {
      const { peers, at } = await read();
      return c.json(summarisePeers(peers, at));
    } catch {
      // A cold or unreachable node is a 503, never a count of zero: `{count: 0}` is a claim.
      return c.json({ error: "peer count unavailable" }, 503);
    }
  });
  app.get(NETWORK_PEER_SOFTWARE_PATH, async (c) => {
    try {
      const { peers, at } = await read();
      return c.json(summarisePeerSoftware(peers, at));
    } catch {
      return c.json({ error: "peer software unavailable" }, 503);
    }
  });
  return app;
}
