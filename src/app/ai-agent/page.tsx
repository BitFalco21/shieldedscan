import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AgentPage } from "@/features/agent/AgentPage";
import { isAgentEnabled } from "@/lib/agent";
import { loadStartPreviews } from "./load-start-previews";

export const metadata: Metadata = { title: "Zeno — AI agent" };

/**
 * Rendered on request, never at build, so a deploy cannot depend on the API; the edge cache
 * (`lib/edge-cache.ts`) shares one render among readers. Each figure on a card prints the block or
 * the period it covers.
 */
export const dynamic = "force-dynamic";

/**
 * `/ai-agent`, gated on the deployment's own flag.
 *
 * `notFound()` rather than a "coming soon" page: an unfinished feature reachable by URL is
 * indistinguishable from a finished one. There is deliberately no `loading.tsx` above this
 * route: one creates a Suspense boundary that commits HTTP 200 before this component runs, so
 * a not-found screen would be served with the wrong status.
 */
export default async function Page() {
  if (!isAgentEnabled) notFound();
  return <AgentPage previews={await loadStartPreviews()} />;
}
