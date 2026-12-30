import { Badge } from "@/components/Badge";
import Link from "@/components/Link";
import { SAPLING_PAUSE } from "@/domain/quantum-roadmap";
import { network } from "@/lib/network";

export interface SaplingPauseNoticeProps {
  /** The height the page was read at: the line goes once the chain reaches the proposed block. */
  height: number;
}

/**
 * What a Sapling holder is asked to do while the pause is a proposal. Mainnet only. It retires
 * itself at the proposed height, where it would be wrong whichever way the decision went.
 */
export function SaplingPauseNotice({ height }: SaplingPauseNoticeProps) {
  if (network !== "mainnet" || height >= SAPLING_PAUSE.height) return null;
  return (
    <p className="mt-4 max-w-3xl text-xs leading-relaxed text-ink-dim">
      <Badge tone="warn">proposed</Badge> A temporary pause of Sapling on {SAPLING_PAUSE.day}, or
      sooner if attacks improve. The ten organisations behind it ask holders to move their ZEC out
      first.{" "}
      <Link
        href={`/quantum#${SAPLING_PAUSE.stepId}`}
        className="whitespace-nowrap text-green hover:underline"
      >
        what is proposed
      </Link>
    </p>
  );
}
