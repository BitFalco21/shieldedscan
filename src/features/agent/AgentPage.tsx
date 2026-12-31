import Link from "@/components/Link";
import { AgentConsole } from "./AgentConsole";
import type { StartPreviews } from "./start-previews";
import { ZenoDisclosures } from "./ZenoDisclosures";

export interface AgentPageProps {
  /** The start cards' live figures, read on the server. */
  previews: StartPreviews;
}

/**
 * The /ai-agent page: Zeno's console, and nothing around it. The page header is the rail's ZENO
 * wordmark, the standing notice sits directly above the composer it is about, and the
 * disclosures live in the rail's foot behind `<details>` the reader controls, which needs no
 * JavaScript.
 *
 * The disclosures live in `ZenoDisclosures`, shared with the Zeno drawer on `/learn` so both
 * places say the same thing.
 */
export function AgentPage({ previews }: AgentPageProps) {
  return (
    <>
      <AgentConsole previews={previews} about={<ZenoDisclosures />} />

      <noscript>
        <p className="mt-3 text-xs text-ink-faint">
          Zeno needs JavaScript, because the answer streams in as it is written. The{" "}
          <Link href="/api-docs" className="text-green hover:underline">
            API reference
          </Link>{" "}
          answers the same questions without it.
        </p>
      </noscript>
    </>
  );
}
