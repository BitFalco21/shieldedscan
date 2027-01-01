import type { ServerAddress } from "./grpc-stream";

/**
 * The public light wallet servers checked each hour, in the order of the alphabet. Each was taken from
 * a wallet's own list or a public one and opened by hand; a personal machine is not listed. Adding one
 * is a commit.
 */
const HTTPS = 443;
const at = (host: string, port = HTTPS): ServerAddress => ({ host, port });

export const CHECKED_SERVERS: readonly ServerAddress[] = [
  at("ap.zec.rocks"),
  at("eu.zec.rocks"),
  at("eu.zec.stardust.rest"),
  at("l.ombie.cash"),
  at("lwd.bunny-zec.xyz"),
  at("lwd.z0n.jp"),
  at("lwd.zcashexplorer.app", 9067),
  at("lwd.zfnd.org"),
  at("na.zec.rocks"),
  at("rpc.fastz.cash"),
  at("rpc.zecblock.com"),
  at("sa.zec.rocks"),
  at("us.zec.stardust.rest"),
  at("zcash.rotko.net"),
  at("zec-node.cakewallet.com"),
  at("zec.rocks"),
  at("zero.zec.rocks"),
];

/** How a server is named in the database, the API and on the page. */
export const serverName = ({ host, port }: ServerAddress): string =>
  port === HTTPS ? host : `${host}:${port}`;
