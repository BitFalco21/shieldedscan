import Link from "@/components/Link";
import type { MempoolWaitLine } from "@/domain";
import { formatCount } from "@/lib/format";

export interface MempoolWaitNoteProps {
  line: MempoolWaitLine;
}

/** How long transactions waited to be mined lately: an observation, never advice on a next one. */
export function MempoolWaitNote({ line }: MempoolWaitNoteProps) {
  const seconds = (n: number) => `${formatCount(n)}\u00a0s`;
  return (
    <p className="mt-3 text-sm text-ink-dim">
      Half of transactions were mined within {seconds(line.medianSeconds)}, 9 in 10 within{" "}
      {seconds(line.p90Seconds)} (last {line.days} days).{" "}
      {line.noFaster
        ? "Paying 5,000+ zats per action was no faster than paying 1,000–4,999. "
        : null}
      <Link href="/api-docs#mempool-waits" className="text-green hover:text-ink-bright">
        Get this data
      </Link>
    </p>
  );
}
