/**
 * The surface under test, shared by every spec.
 *
 * The route inventory lives in one place: a page added to this list is immediately covered by
 * the link crawl, the overflow sweep, the asset check and the other whole-site sweeps.
 */

import type { Page } from "@playwright/test";

/** Fully shielded Orchard z->z transaction, from src/fixtures/transactions.ts. */
export const SHIELDED_TXID = "a3f29c4e".padEnd(64, "0");
/**
 * Sprout unshielding (z->t), modelled on real mainnet `750b0dc0...` in block 460,495, a shape
 * that exercises the Sprout fee term. Seeded with the real txid's own prefix so the fixture and
 * its source are greppable together.
 */
export const SPROUT_TXID = "750b0dc0".padEnd(64, "0");
/** Fully shielded Orchard z->z transaction still in the mempool, from src/fixtures/mempool.ts. */
export const MEMPOOL_TXID = "dead01".padEnd(64, "0");
/** A txid the fixture zero-indexer hub holds for its next batch (src/fixtures/ids.ts). */
export const HUB_QUEUED_TXID = "5ea1ed0000000000000000000000000000000000000000000000000000c0ffee";
export const TRANSPARENT_ADDR = "t1XWk29dAliceFixtureAddr000001";
/** A real pool payout address the fixture chain mines to, named "Foundry USA" with a logo. */
export const POOL_PAYOUT_ADDR = "t1SqwRAAdSig6dE4EBPLonAait219VmkUjP";
export const SHIELDED_ADDR = "zs1exampleshieldedsaplingaddressfixture0000000000000001";
/**
 * The site's own donation address (src/lib/donation.ts) — a REAL unified address, so
 * the receivers panel decodes on it (Sapling + Orchard). It renders with no chain data,
 * which is what lets a fixture build serve it.
 */
export const UNIFIED_ADDR =
  "u1a4w9rqrv2knrp58qa5cwak545ul30rq4txh0nfs7hytjxlpcpswhzpattjx9w7c6tcvdw4n5rk92qqln7wc7yfzsdf9g84wf4fr7dyd7p7hup0rc4rj5sxydj98wk750q97dymkgddqs3qlfw2pkrpunle725ldf8aznfmg98g88gu5n";
/** The fixture chain's post-quantum address (NU8): a real mainnet `tu1`, paid by two transactions. */
export const POST_QUANTUM_ADDR =
  "tu1p8asl6jmwygq5uxklyuwunnv83fxrntnvxy2w32c6m665nepqp5rs8ttezzv4f2emkkthn3jylg98n2lfvkl37rk";
/** A v7 transaction spending one post-quantum output into another. */
export const POST_QUANTUM_TXID = "b0a5a10002".padEnd(64, "0");
/** A 2-of-3 post-quantum spend, and the address of the coin it spends. */
export const POST_QUANTUM_MULTI_TXID = "b0a5a10003".padEnd(64, "0");
export const POST_QUANTUM_MULTI_ADDR =
  "tu1lvpafwrhycecllj9wz2qc9kyk3tpefd99934xh60q8aflcu0exf3guc23hmf875sej8l9a06suetzmtj4y5mynxe";
export const TIP_HEIGHT = 2_481_032;

/** Every page a visitor can reach, with a seed that exists in the fixture chain. */
export const ROUTES: readonly string[] = [
  "/",
  "/blocks",
  `/block/${TIP_HEIGHT}`,
  "/txs",
  `/tx/${SHIELDED_TXID}`,
  `/tx/${SPROUT_TXID}`,
  `/tx/${MEMPOOL_TXID}`,
  `/tx/${POST_QUANTUM_TXID}`,
  `/tx/${POST_QUANTUM_MULTI_TXID}`,
  // Queued at a zero-indexer hub: in no node's mempool, so the page stands in for the
  // transaction. Only on a build that asks a hub; elsewhere it is a 404.
  ...(process.env.NEXT_PUBLIC_ZERO_INDEXER_HUB === "1" ? [`/tx/${HUB_QUEUED_TXID}`] : []),
  `/address/${TRANSPARENT_ADDR}`,
  // A mining pool's payout address: the name-tag chip with a logo in it.
  `/address/${POOL_PAYOUT_ADDR}`,
  `/address/${SHIELDED_ADDR}`,
  `/address/${UNIFIED_ADDR}`,
  `/address/${POST_QUANTUM_ADDR}`,
  `/address/${POST_QUANTUM_MULTI_ADDR}`,
  "/shielded",
  // The shielded-pools view: a different page behind the same path, served by the proxy.
  "/shielded?view=shielded",
  "/cross-chain",
  "/cross-chain/flows",
  "/cross-chain/protocols",
  "/cross-chain/tokens",
  "/cross-chain/thor-8842",
  "/analytics",
  // The landing view only. Every `?vs=` selection renders the same components against a
  // different row of the same snapshot, so a second entry would pay for every whole-site
  // sweep twice and cover nothing new; `compare.spec.ts` walks the picker's states itself.
  "/compare",
  // The table is a genuinely different tree from the landing view's two cards — a wide
  // `DataTable` — so it earns its own entry: the overflow, contrast and value sweeps have
  // something here they cannot see on `/compare`.
  "/compare/all",
  // Prerendered and warmed rather than dynamic — the sweep covers it like any other page;
  // `halving.spec.ts` covers the parts only a ticking clock can have.
  "/halving",
  // The slot machine. `satoshi.spec.ts` covers what only a pull can show; the sweeps here
  // cover the page at rest.
  "/satoshi",
  // Static sourced answers plus a few live rows; `fact-check.spec.ts` covers the anchors and
  // the outbound-link rules.
  "/fact-check",
  // Static sourced plan plus one supply read and a daily-closes chart; `quantum.spec.ts` covers
  // the outbound-link rules and that the shown parts add up.
  "/quantum",
  // One server in every state; `wallet-servers.spec.ts` covers the phone widths.
  "/wallet-servers",
  // The mining-cost map at rest; `mining-cost.spec.ts` covers the zoom, the band toggle and
  // the no-egress claim that only interaction can show.
  "/mining-cost",
  // Prerendered reference page; zips.spec.ts covers the href-shape invariant.
  "/zips",
  // A Zcash Name System name with a history (updated, claimed), so the table is swept;
  // `zns.spec.ts` covers search, the miss and the stale states.
  "/name/abraham",
  // The ecosystem map: static editorial data, every icon self-hosted, every project a link out.
  "/ecosystem",
  // The learning page at rest (practice mode); `learn.spec.ts` covers the simulator, the guided
  // run and the real checks that only interaction can show.
  "/learn",
  // The live stage at rest: frame 0 is a real render of the boxes, the ribbons, the ledger
  // rows and the newest block's movements, so every sweep here covers it exactly as it covers
  // any other page. `pulse.spec.ts` covers what only a mounted transport can show.
  "/pulse",
  // The node map's seven tabs at rest; `network.spec.ts` covers the lens, the ghost toggle,
  // the zoom, the sky after mount, the chip surviving a page turn and the no-address sweep.
  "/network",
  "/network/map",
  "/network/software",
  "/network/software/zakura",
  "/network/software/zebra",
  "/network/software/zcashd",
  "/network/upgrade",
  "/network/health",
  "/network/nodes",
  // The attestations tab exists only where the hub lookup is on, like the waiting page.
  ...(process.env.NEXT_PUBLIC_ZERO_INDEXER_HUB === "1" ? ["/network/attestations"] : []),
  "/rich-list",
  "/charts",
  "/charts/median-fee",
  // Two charts whose legends are buttons (a stacked area and stacked bars), so the a11y, class and
  // overflow sweeps see them.
  "/charts/transparent-coin-age",
  "/charts/node-hosting",
  "/charts/node-countries",
  "/charts/fee-convention",
  // One entry: `filters.spec.ts` discovers the window chips from the DOM and exercises them, and
  // every route here is walked sequentially by several sweeps.
  "/miners",
  "/miners/foundry",
  // The exchange flows, default window and one exchange (Gemini carries the page's one tip).
  "/exchanges",
  "/exchanges?exchange=gemini&window=90d",
  // Old coins spent, by day and by month.
  "/revived-supply",
  "/revived-supply?window=1y",
  "/mempool",
  "/reorgs",
  "/donate",
  "/api-docs",
  "/mcp",
  "/about",
  "/brand",
  "/privacy",
  "/terms",
  "/search?q=hello%20world",
  // `/ai-agent` joins the sweeps only where the build serves it: the route `notFound()`s when
  // the flag is off, so listing it unconditionally would fail the link crawl for the correct
  // reason.
  ...(process.env.NEXT_PUBLIC_AGENT_ENABLED === "1" ? ["/ai-agent"] : []),
];

/** The two viewports every visual and layout assertion runs at. */
export const VIEWPORTS = {
  mobile: { width: 375, height: 812 },
  desktop: { width: 1440, height: 900 },
} as const;

export type ViewportName = keyof typeof VIEWPORTS;

/**
 * Collect console errors and uncaught exceptions for the life of the page, so a page that
 * looks fine but throws still fails.
 */
export function collectPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(`${error.name}: ${error.message}`));
  return errors;
}

/** Ignore console noise that is not ours — favicon 404s in dev, extension chatter. */
export function isOurError(text: string): boolean {
  return !/favicon|chrome-extension|Download the React DevTools/i.test(text);
}

/**
 * Settle the page before measuring geometry.
 *
 * `networkidle` alone is not enough: under parallel workers, measuring while the web font is
 * still swapping in compares text laid out in a fallback face against containers sized for
 * JetBrains Mono, and reports phantom overflows.
 *
 * `document.fonts.ready` is the actual signal, plus one frame so any resulting reflow has been
 * applied. Anything still failing after this is a layout bug, not a timing one.
 */
export async function settleLayout(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle");
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  });
}
