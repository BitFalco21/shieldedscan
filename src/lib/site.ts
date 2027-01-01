import { API_URL, MAINNET_SITE_URL, TESTNET_SITE_URL, isTestnet, network } from "./network";
import { ONION_API_URL, ONION_SITE_URL } from "./onion";

/**
 * Deployment-level configuration. Read from the environment so the same build can
 * run locally, as a private preview, and in production.
 *
 * On the testnet deployment the canonical URL is derived from the network flag, not from
 * NEXT_PUBLIC_SITE_URL: the shared `netlify.toml` pins that variable to the mainnet origin
 * for every production context, and file config outranks the dashboard, so the testnet
 * site could not set its own value even deliberately.
 */
export const siteUrl = isTestnet
  ? TESTNET_SITE_URL
  : (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000");

/**
 * True in the copy built for the onion address, which differs only in what an address decides: it is
 * never indexed, has no menu link to our sites outside Tor, and counts no visitor by address.
 */
export const isOnion = siteUrl === ONION_SITE_URL;

/** The name printed on share images: the one people can read, on either address. */
export const siteLabel = (isOnion ? MAINNET_SITE_URL : siteUrl).replace(/^https?:\/\//, "");

/** True only on the public stage. Preview deployments must stay un-indexable. */
export const isPublicStage = process.env.NEXT_PUBLIC_STAGE === "public";

/**
 * Whether search engines may list this deployment: the public mainnet site at its own domain. The
 * testnet and the onion copy both run at the public stage and are never listed.
 */
export const isIndexable = isPublicStage && !isTestnet && !isOnion;

/** The public API at its own domain. */
export const PUBLIC_API_URL = API_URL.mainnet;

/**
 * The public API's origin for this copy of the site. One constant serving three consumers that must agree: the CSP's
 * `connect-src` (or the playground's requests are blocked by our own header), the docs
 * page's copy, and the try-it playground itself.
 */
export const apiBaseUrl =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? (isOnion ? ONION_API_URL : API_URL[network]);
