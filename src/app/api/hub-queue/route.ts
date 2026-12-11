import { NextResponse } from "next/server";
import { getDataSource } from "@/data";
import { TXID_HEX } from "@/domain";
import { nullIfTransient, nullIfTransientOrUnmounted } from "@/lib/transient-upstream";
import type { HubPollResponse } from "@/lib/hub-poll";
import { isHubLookupEnabled } from "@/lib/zero-indexer-hub";

/**
 * The waiting page's poll (`HubQueueRefresh`): is the transaction here yet, and if not, what does
 * the zero-indexer hub say? The browser asks this origin; only the API asks the hub, which caches
 * each answer, so a page left open costs the hub at most one question per answer window.
 *
 * Never cached: a stale "queued" would keep a reader waiting on a transaction already here. A read
 * that fails, transient or against an API without the hub route, is `unavailable`, which the page
 * treats as "keep waiting", never as gone.
 */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

function respond(body: HubPollResponse, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(request: Request): Promise<NextResponse> {
  const txid = (new URL(request.url).searchParams.get("txid") ?? "").trim().toLowerCase();
  if (!isHubLookupEnabled) return respond({ txid, state: "off" }, 404);
  if (!TXID_HEX.test(txid)) return respond({ txid, state: "unknown" }, 400);
  const data = getDataSource();
  const tx = await nullIfTransient(() => data.getTransaction(txid));
  if (tx) return respond({ txid, state: "found" });
  if (tx === null) return respond({ txid, state: "unavailable" });
  const hub = await nullIfTransientOrUnmounted(() => data.getHubQueue(txid));
  return respond({ txid, state: hub?.state ?? "unavailable" });
}
