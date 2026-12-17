import { shortHash } from "./format";

/**
 * The title of a page about one thing, shared by the page itself and by the card a link-preview
 * service is given for it (`link-preview.ts`), so a link and its page carry the same name.
 */
export const entityTitle = {
  tx: (txid: string) => `Transaction ${shortHash(txid, 8)}`,
  block: (id: string) => `Block ${id}`,
  address: (address: string) => `Address ${shortHash(address, 8)}`,
  "cross-chain": (id: string) => `Transfer ${id}`,
} as const;

export type EntityRoute = keyof typeof entityTitle;
