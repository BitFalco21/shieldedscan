/**
 * `chain_history`: figures for a named past period that no `chain_activity` mode holds. A tool of its
 * own because its periods can be hours or minutes, where every window there is whole UTC days.
 */
export const CHAIN_HISTORY_MODES = [
  "blocks",
  "largest",
  "versions",
  "output-types",
  "holders",
  "top-holders",
] as const;
export type ChainHistoryMode = (typeof CHAIN_HISTORY_MODES)[number];

export const CHAIN_HISTORY_GROUP_BY = ["none", "hour", "day", "month"] as const;

/** The longest trailing window in hours: what `/v1/analytics/blocks` reads by the hour. */
export const MAX_LAST_HOURS = 168;

export const DEFAULT_LARGEST_ROWS = 5;

const REPEAT =
  "Repeat anything `coverage.notes` says is missing: a period it does not cover is not a period in which nothing happened.";

export const HISTORY_BLOCKS_NOTE = `BLOCKS AND THE TIME BETWEEN THEM, from every block this explorer indexed, by the time in the block's header (UTC). \`totals\` is the whole window; \`points\`, when present, are its hours, days or months, and \`extremes\` names the period with the most and the fewest transactions over ALL of the whole ones, trimmed or not (a point marked \`partial\` is not over or is cut by the window, so never call it the quietest): \`tied\` above 1 means several periods share the figure, so name none as the only one.

\`transactions\` EXCLUDES coinbase and \`coinbase\` counts those apart, one per block: say which you quote. \`feesZat\` covers \`feeBlocks\` of the \`blocks\`.

\`averageSeconds\` and \`longest\` are the time between a block and the one below it. \`longest.height\` is the block that ENDED the gap. Miners set header times, so this is not when a block reached the network, and a few minutes either way is normal. \`over10Minutes\`, \`over30Minutes\` and \`over60Minutes\` count gaps longer than each, one inside the other: never add them.

A period with \`blocks\` 0 is a real gap in which nothing was mined, not an outage of this explorer. ${REPEAT}`;

export const HISTORY_LARGEST_NOTE = `THE LARGEST TRANSACTIONS OF THE WINDOW BY A PUBLIC AMOUNT, over every transaction this explorer indexed. \`by\` says which amount: \`transparent\` is what a transaction paid to transparent outputs, CHANGE INCLUDED, so it can be far more than what changed hands, or, when it paid none (a shielding without change), what it spent from them; \`shielding\` is what entered the shielded pools, \`unshielding\` what left them, \`migration\` what moved from one pool to another.

NEVER CALL ONE "THE LARGEST ZCASH TRANSACTION": amounts inside a pool are encrypted, so say the largest transparent amount, shielding, unshielding or migration, and never call a transparent one of kind mixed a payment: it may be a shielding. Never say who sent it or why. \`tiedAtEnd\` true means a transaction left off has the same amount as the last one listed.

\`atLeast\` is how many of the window's transactions reached each amount, each row including the ones below it: quote the row asked for and never subtract or add rows. When the amount asked for is not a row, give the rows on either side and say the exact one is not counted. \`unmeasured\`, when above 0, is transactions whose amount this explorer cannot state, or whose net amount is below zero. ${REPEAT}`;

export const HISTORY_VERSIONS_NOTE = `TRANSACTIONS BY VERSION NUMBER, coinbase INCLUDED as its own kind. \`share\` is of every transaction in the period. A version is a format, not a pool and not a privacy level: v4 can carry Sprout and Sapling, v5 Sapling and Orchard, v6 Ironwood too, and v7 came with NU8. ${REPEAT}`;

export const HISTORY_OUTPUT_TYPES_NOTE = `TRANSPARENT OUTPUTS CREATED, BY SCRIPT TYPE, coinbase included. \`nulldata\` is OP_RETURN: it carries data and pays nobody. \`pubkeyhash\` pays a t1 address, \`scripthash\` a t3 address, \`pq-bonsai\` is a post-quantum output (NU8), \`pubkey\` a bare public key. \`transactions\` is how many carried at least one output of that type, so it does not add up across types. What an OP_RETURN says is not read here. ${REPEAT}`;

export const HISTORY_HOLDERS_NOTE = `TRANSPARENT HOLDERS AT THE END OF EACH MONTH: \`addresses\` is how many transparent addresses held any ZEC at the month's last block, \`held\` what they held together, \`atLeast\` how many held that much or more (each row includes the ones below it: never add or subtract them), \`top\` what the largest 10, 100 and 1,000 held, as a share of \`held\`.

These are LEVELS at a month's end: never add months. AN ADDRESS IS NOT A PERSON: one exchange holds many and one address can hold many people's coins, so never call these users. The share is of transparent value, not of all ZEC, and shielded holders are not counted and cannot be. \`change\` compares the first and last months listed. ${REPEAT}`;

export const HISTORY_TOP_HOLDERS_NOTE = `THE LARGEST TRANSPARENT ADDRESSES AT THE END OF ONE PAST MONTH, at block \`height\`. The balances are of that block, not of today: say the month with every figure. Give each address in full. A \`label\` is the name this site prints beside that address today; an address without one has no known owner, so never guess one, and never merge two addresses into one owner. Shielded balances are in no ranking. ${REPEAT}`;
