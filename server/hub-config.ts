/**
 * Which zero-indexer hub this deployment asks (`hub-queue.ts`), from `ZERO_INDEXER_HUB_URL`.
 *
 * Pure, so the API's config (which refuses to start on a bad value) and the agent's account of
 * `/privacy` read the same answer. Mainnet only: the hub publishes mainnet transactions, and a
 * testnet deployment asking it would send testnet txids to a mainnet service for nothing. Off with
 * the other internet sources under `EXTERNAL_SOURCES=0`.
 *
 * There is no default: the address is the one Shielded Labs gave us, set in the deployment's
 * configuration, so a copy of this code asks no hub until its operator names one. The configured
 * address is public: `/v1/network/attestations` states it.
 */
export type HubUrl = { url: string } | { off: true } | { invalid: string };

export function hubUrlFromEnv(env: Readonly<Record<string, string | undefined>>): HubUrl {
  const raw = (env.ZERO_INDEXER_HUB_URL ?? "").trim();
  if (raw === "" || env.EXTERNAL_SOURCES === "0") return { off: true };
  if ((env.ZCASH_NETWORK ?? "mainnet") !== "mainnet" && env.ZCASH_NETWORK !== "") {
    return { off: true };
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { invalid: "is not a URL" };
  }
  // HTTPS only: the certificate is what proves the hub's name, and a txid sent in the clear
  // would tell every hop what was asked.
  if (url.protocol !== "https:" || url.search !== "" || url.hash !== "") {
    return { invalid: "must be an https:// URL with no query" };
  }
  return { url: url.origin + url.pathname.replace(/\/+$/, "") };
}

/** Whether this deployment asks a hub, for the agent's account of `/privacy`. */
export function hubLookupConfigured(env: Readonly<Record<string, string | undefined>>): boolean {
  return "url" in hubUrlFromEnv(env);
}
