import {
  estimateStop,
  upcomingStops,
  type BlockMarks,
  type CountdownBucket,
  type UpgradeCountdown as Countdown,
} from "@/domain";
import { Badge } from "@/components/Badge";
import { DataTable } from "@/components/DataTable";
import { Panel } from "@/components/Panel";
import { formatCount } from "@/lib/format";
import { formatWindow } from "../net-format";
import {
  formatDayMonth,
  formatDaysAhead,
  formatReadInstant,
  summariseVersions,
} from "./client-format";
import { StopTimeline } from "./StopTimeline";

export interface UpgradeCountdownProps {
  countdown: Countdown;
  /** The tip, the measured spacing and the read's instant every estimate counts from. */
  marks: BlockMarks;
  /** The crawl's answering window, seconds: what "still answered" covers. */
  windowSeconds: number;
}

/** A week at most: past it a stop is not yet a warning. */
const SOON_SECONDS = 7 * 86_400;

/**
 * Zakura's stop heights against our tip: which nodes run a release already past its height, which
 * stop before the newest release does, and which stop with it. Every date is an estimate at the
 * last seven days' measured spacing, in UTC; a release whose height cannot be read is listed and
 * left out of the three counts.
 */
export function UpgradeCountdown({ countdown, marks, windowSeconds }: UpgradeCountdownProps) {
  const { tipHeight, spacingSeconds, asOf } = marks;
  const when = (height: number) => estimateStop(height, tipHeight, spacingSeconds, asOf);
  const latest = countdown.latest;
  const stops = upcomingStops(countdown, tipHeight).flatMap((s) => {
    const e = when(s.stopHeight);
    return e.at === null
      ? []
      : [
          {
            stopHeight: s.stopHeight,
            nodes: s.nodes,
            label: summariseVersions(s.versions),
            inSeconds: e.at - asOf,
            tone:
              latest !== null && s.stopHeight >= latest.stopHeight
                ? ("latest" as const)
                : ("soon" as const),
          },
        ];
  });
  return (
    <Panel title="upgrade countdown">
      <p className="mb-3 max-w-[74ch] text-xs text-ink-dim">
        Each release stops at a block height written in its source. Dates are estimates at the last
        seven days&apos; measured{" "}
        {spacingSeconds === null ? "pace" : `${spacingSeconds.toFixed(1)} s a block`}, UTC, from
        block {formatCount(tipHeight)}, read {formatReadInstant(asOf)}.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <CountdownCard
          label="Past their stop height"
          bucket={countdown.stopped}
          tone="text-red"
          detail={(b) =>
            `${summariseVersions(b.versions)} · still answered in the last ${formatWindow(windowSeconds)}`
          }
        />
        <CountdownCard
          label={
            countdown.sooner.byHeight !== null && when(countdown.sooner.byHeight).at !== null
              ? `Stop ${formatDaysAhead(when(countdown.sooner.byHeight).at! - asOf)} after the read`
              : "Stop before the newest"
          }
          bucket={countdown.sooner}
          tone="text-warn"
          detail={(b) => `${summariseVersions(b.versions)} · ${stopLine(b, when)}`}
        />
        <CountdownCard
          label={
            countdown.atLatest.byHeight !== null && when(countdown.atLatest.byHeight).at !== null
              ? `Stop ${formatDaysAhead(when(countdown.atLatest.byHeight).at! - asOf)} after the read`
              : "Stop with the newest"
          }
          bucket={countdown.atLatest}
          tone="text-ink-bright"
          detail={(b) => `${summariseVersions(b.versions)} · ${stopLine(b, when)}`}
        />
      </div>
      <StopTimeline stops={stops} asOf={asOf} />
      <DataTable
        caption="Zakura releases and their stop heights"
        density="compact"
        columns={[
          { label: "version" },
          { label: "nodes", align: "right" },
          { label: "stop height", align: "right" },
          { label: "blocks left", align: "right", className: "hidden sm:table-cell" },
          { label: "est. date", align: "right" },
          { label: "status" },
        ]}
      >
        {countdown.rows.map((r) => {
          const stop = r.stop.kind === "height" ? r.stop.stop.stopHeight : null;
          const e = stop === null ? null : when(stop);
          return (
            <tr key={r.version ?? "none"}>
              <td className="tabular-nums">{r.version ?? "no version"}</td>
              <td className="text-right tabular-nums">{formatCount(r.nodes)}</td>
              <td className={`text-right tabular-nums ${stop === null ? "text-ink-faint" : ""}`}>
                {stop === null ? "not readable" : formatCount(stop)}
              </td>
              <td className="hidden text-right tabular-nums sm:table-cell">
                {e === null || e.blocksLeft <= 0 ? "" : formatCount(e.blocksLeft)}
              </td>
              <td className="text-right tabular-nums">
                {e === null
                  ? ""
                  : e.blocksLeft <= 0
                    ? "passed"
                    : e.at === null
                      ? ""
                      : formatDayMonth(e.at)}
              </td>
              <td>
                <StopBadge row={r.stop} estimate={e} asOf={asOf} />
              </td>
            </tr>
          );
        })}
      </DataTable>
      <CountdownNotes countdown={countdown} />
    </Panel>
  );
}

function stopLine(b: CountdownBucket, when: (height: number) => { at: number | null }): string {
  if (b.byHeight === null) return "none";
  const at = when(b.byHeight).at;
  return `by block ${formatCount(b.byHeight)}${at === null ? "" : ` · est. ${formatDayMonth(at)}`}`;
}

function CountdownCard({
  label,
  bucket,
  tone,
  detail,
}: {
  label: string;
  bucket: CountdownBucket;
  tone: string;
  detail: (b: CountdownBucket) => string;
}) {
  return (
    <div className="min-w-0 rounded-md border border-edge-faint px-3.5 py-3">
      <div className="microlabel">{label}</div>
      <div className={`countdown-figure mt-1 ${bucket.nodes === 0 ? "text-ink-dim" : tone}`}>
        {formatCount(bucket.nodes)} <span className="text-[13px] text-ink-dim">nodes</span>
      </div>
      <div className="text-xs text-ink-dim">{bucket.nodes === 0 ? "none" : detail(bucket)}</div>
    </div>
  );
}

function StopBadge({
  row,
  estimate,
  asOf,
}: {
  row: Countdown["rows"][number]["stop"];
  estimate: { blocksLeft: number; at: number | null } | null;
  asOf: number;
}) {
  if (row.kind === "unreadable") return <Badge tone="faint">{row.reason}</Badge>;
  if (estimate === null || estimate.blocksLeft <= 0) return <Badge tone="warn">past stop</Badge>;
  if (estimate.at === null) return <Badge tone="neutral">ahead</Badge>;
  const seconds = estimate.at - asOf;
  return (
    <Badge tone={seconds <= SOON_SECONDS ? "warn" : "dim"}>
      {(seconds / 86_400).toFixed(1)} days
    </Badge>
  );
}

/** The footnotes the rows call for, and only those: each names the versions it is about. */
function CountdownNotes({ countdown }: { countdown: Countdown }) {
  const latest = countdown.latest;
  const early = countdown.rows.flatMap((r) =>
    r.version !== null &&
    /-/.test(r.version) &&
    r.stop.kind === "height" &&
    latest !== null &&
    r.stop.stop.stopHeight < latest.stopHeight &&
    r.version.startsWith(latest.version)
      ? [r.version]
      : [],
  );
  const own = countdown.rows.filter(
    (r) => r.stop.kind === "unreadable" && r.stop.reason === "own build",
  );
  const untagged = countdown.rows.flatMap((r) =>
    r.stop.kind === "unreadable" && r.stop.reason === "not in our table"
      ? [r.version ?? "no version"]
      : [],
  );
  const notes = [
    ...(early.length > 0 && latest !== null
      ? [
          `A pre-release can carry an earlier cap than the release after it: ${early.join(", ")} stops before ${latest.version}.`,
        ]
      : []),
    ...(own.length > 0
      ? ["An own build (-modified) is its operator's source, so its height cannot be read."]
      : []),
    ...(untagged.length > 0
      ? [
          `${untagged.join(", ")} ${untagged.length === 1 ? "has" : "have"} no tag in our table, so no height is stated.`,
        ]
      : []),
  ];
  if (notes.length === 0) return null;
  return <p className="mt-3 max-w-[74ch] text-xs text-ink-faint">{notes.join(" ")}</p>;
}
