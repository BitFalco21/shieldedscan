import { ONION_HOST } from "@/lib/onion";

/**
 * This site's onion address in an answer. It is 56 random-looking characters and a model can drop one
 * while copying, so a near miss is written from the constant.
 */

/** Copying slips stay within this. Nobody can make a working address this close to ours. */
const MAX_SLIPS = 3;

const ONION_RE = new RegExp(
  String.raw`(https?://)?(?<![\w.-])(api\.)?([a-z0-9-]{${ONION_HOST.length - 6 - MAX_SLIPS},${ONION_HOST.length - 6 + MAX_SLIPS}}\.onion)(?![\w-]|\.\w)`,
  "gi",
);

/** The exact address, of the site or of its API, with or without a path. Onion pages have no https. */
const EXACT_RE = new RegExp(
  String.raw`^(?:http://)?(?:api\.)?${ONION_HOST.replace(".", String.raw`\.`)}(?:[/?#]\S*)?$`,
);

export const isOwnOnionAddress = (address: string): boolean => EXACT_RE.test(address);

/** Characters to add, drop or change to turn `a` into `b`. */
function slips(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const changed = previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1);
      row.push(Math.min(changed, previous[j]! + 1, row[j - 1]! + 1));
    }
    previous = row;
  }
  return previous[b.length]!;
}

/** Writes a near miss exactly. Another onion address is left as it is, for the caller to remove. */
export function correctOwnOnion(text: string): string {
  return text.replace(ONION_RE, (match, scheme?: string, api?: string, host?: string) => {
    if (slips((host ?? "").toLowerCase(), ONION_HOST) > MAX_SLIPS) return match;
    return `${scheme === undefined ? "" : "http://"}${api === undefined ? "" : "api."}${ONION_HOST}`;
  });
}
