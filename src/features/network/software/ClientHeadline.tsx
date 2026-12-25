import {
  estimateStop,
  isNewestSeen,
  newestRelease,
  type BlockMarks,
  type NodeSoftware,
  type NodeSoftwareProfile,
  type UpgradeCountdown,
} from "@/domain";
import { formatCount } from "@/lib/format";
import { netPct } from "../net-format";
import { formatDayMonth } from "./client-format";

export interface ClientHeadlineProps {
  software: NodeSoftware;
  profile: NodeSoftwareProfile;
  /** Null when the block read failed: the sentence then says nothing about blocks. */
  marks: BlockMarks | null;
  /** Zakura's countdown; null for a client with no stop heights. */
  countdown: UpgradeCountdown | null;
}

/**
 * The page's one sentence: the share of last week's blocks built on this client, then the fact a
 * reader should act on. "Built on", never "produced": the mark names the software that built the
 * block template, not who mined it.
 */
export function ClientHeadline({ software, profile, marks, countdown }: ClientHeadlineProps) {
  const name = profile.client;
  const built =
    marks !== null && software.mark !== null && marks.totals.blocks > 0 ? (
      <>
        Blocks built on <em className="text-ink-bright not-italic">{name}</em>:{" "}
        {netPct(marks.totals[software.mark], marks.totals.blocks)} of last week&apos;s.{" "}
      </>
    ) : null;
  const soon = countdown?.sooner;
  const at =
    soon && soon.byHeight !== null && marks !== null
      ? estimateStop(soon.byHeight, marks.tipHeight, marks.spacingSeconds, marks.asOf).at
      : null;
  const newest = newestRelease(profile.releases);
  const onNewest = profile.releases.find((r) => r.version === newest)?.nodes ?? 0;
  return (
    <p className="max-w-[72ch] text-[17px] leading-relaxed text-balance text-ink">
      {built}
      {software.mark === null ? (
        <>
          {name} runs on {formatCount(profile.nodes)} of {formatCount(profile.answering)} listening
          nodes. It writes no mark into a coinbase, so no block can be attributed to it.
        </>
      ) : soon && soon.nodes > 0 && soon.byHeight !== null ? (
        <>
          <b className="font-normal text-warn">
            {formatCount(soon.nodes)} of its {formatCount(profile.nodes)} listening nodes
          </b>{" "}
          run releases that stop by block {formatCount(soon.byHeight)}
          {at !== null ? `, est. ${formatDayMonth(at)}` : ""}.
        </>
      ) : newest !== null ? (
        <>
          {formatCount(onNewest)} of its {formatCount(profile.nodes)} listening nodes run {newest},{" "}
          {isNewestSeen(profile.releases, newest)
            ? "the newest release seen"
            : "the newest release on three nodes or more"}
          .
        </>
      ) : (
        <>
          {formatCount(profile.nodes)} of {formatCount(profile.answering)} listening nodes run it.
        </>
      )}
    </p>
  );
}
