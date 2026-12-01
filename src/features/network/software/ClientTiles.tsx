import {
  halfwayTimes,
  newestRelease,
  type BlockMarks,
  type NodeSoftware,
  type NodeSoftwareProfile,
} from "@/domain";
import { StatCard } from "@/components/StatCard";
import { StatGrid } from "@/components/StatGrid";
import { Unmeasured } from "@/components/Unmeasured";
import { formatCount } from "@/lib/format";
import { formatWindow, netPct } from "../net-format";
import { formatIsoDay } from "./client-format";

export interface ClientTilesProps {
  software: NodeSoftware;
  profile: NodeSoftwareProfile;
  marks: BlockMarks | null;
}

/**
 * Four figures, each with its denominator: this client's listening nodes, the share of last
 * week's blocks built on it, its nodes on the newest release, and those behind our tip.
 */
export function ClientTiles({ software, profile, marks }: ClientTilesProps) {
  const newest = newestRelease(profile.releases.map((r) => r.version));
  const onNewest = profile.releases.find((r) => r.version === newest)?.nodes ?? 0;
  const half = newest === null ? undefined : halfwayTimes(profile.history, 1)[0];
  const behind = profile.releases.reduce((s, r) => s + r.behindTip, 0);
  const unknown = profile.releases.reduce((s, r) => s + r.tipUnknown, 0);
  const mark = software.mark;
  return (
    <StatGrid columns={4}>
      <StatCard
        label="Listening nodes"
        value={formatCount(profile.nodes)}
        sub={`of ${formatCount(profile.answering)} answering in the last ${formatWindow(profile.windowSeconds)} · ${netPct(profile.nodes, profile.answering)}`}
      />
      <StatCard
        label={`Blocks built on ${profile.client}`}
        value={
          mark === null ? (
            <span className="text-ink-dim">no mark</span>
          ) : marks === null || marks.totals.blocks === 0 ? (
            <Unmeasured />
          ) : (
            netPct(marks.totals[mark], marks.totals.blocks)
          )
        }
        sub={
          mark === null
            ? "its coinbase names no software"
            : marks === null
              ? "last 7 days"
              : `${formatCount(marks.totals[mark])} of ${formatCount(marks.totals.blocks)} · last 7 days`
        }
      />
      <StatCard
        label={newest === null ? "Newest release seen" : `On ${newest}`}
        value={newest === null ? <Unmeasured /> : formatCount(onNewest)}
        sub={
          newest === null
            ? "no release declared"
            : half === undefined ||
                half.version !== newest ||
                half.firstSeen === profile.history[0]?.day
              ? `${netPct(onNewest, profile.nodes)} of ${profile.client} nodes`
              : half.days === null
                ? `first seen ${formatIsoDay(half.firstSeen)} · not yet on half`
                : `first seen ${formatIsoDay(half.firstSeen)} · half of ${profile.client} nodes in ${half.days} ${half.days === 1 ? "day" : "days"}`
        }
      />
      <StatCard
        label="Behind the tip"
        value={formatCount(behind)}
        sub={`said a height more than ${formatCount(profile.behindTipBlocks)} blocks below ours when we last connected${unknown > 0 ? ` · ${formatCount(unknown)} unknown` : ""}`}
      />
    </StatGrid>
  );
}
