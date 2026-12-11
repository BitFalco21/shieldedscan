import { isTestnet } from "./network";

/**
 * Whether this site asks a zero-indexer hub about a transaction it has no record of. Nothing else
 * in `src/` reads `NEXT_PUBLIC_ZERO_INDEXER_HUB`; it gates the `/tx` page's extra read, the
 * waiting page's poll and the lookup's entry on `/privacy`, so a deployment with the hub off reads
 * and sends exactly what it did before.
 *
 * Absent means off. Set it per deploy context in `netlify.toml` together with the API's own
 * `ZERO_INDEXER_HUB_URL`: the page asks the API, and only the API asks the hub. Mainnet only, as
 * the API's side is.
 */
export const isHubLookupEnabled = process.env.NEXT_PUBLIC_ZERO_INDEXER_HUB === "1" && !isTestnet;
