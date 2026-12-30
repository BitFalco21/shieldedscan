/**
 * The site's address inside the Tor network, and the public API's. Permanent: the name is derived
 * from a key, so another key is another address. `server/Caddyfile.onion` serves both.
 */
export const ONION_HOST = "shield2h2hjg7jlwn3qip7rbwbw5kvbkz7j4jndb65etbxmmnbfu26yd.onion";
export const ONION_SITE_URL = `http://${ONION_HOST}`;
/** Tor ignores a subdomain of an onion address and passes it on, so one key serves both names. */
export const ONION_API_URL = `http://api.${ONION_HOST}`;
