import type { OldCoinsSpent } from "@/domain/awakenings";
import { Panel } from "@/components/Panel";
import { StatCard } from "@/components/StatCard";
import { StatGrid } from "@/components/StatGrid";
import { Unmeasured } from "@/components/Unmeasured";
import { formatCount, formatSharePct, formatZecBalance } from "@/lib/format";
import { AgeBandPanel } from "./AgeBandPanel";
import { AwakeningsChart } from "./AwakeningsChart";

export interface AwakeningsBodyProps {
  spent: OldCoinsSpent;
}

/** Whole coins from 1 ZEC; below it the real precision, never a rounded zero. */
const zec = formatZecBalance;

/** Inclusive whole days between two UTC days. */
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/** The page under its controls, once the window has been read. */
export function AwakeningsBody({ spent }: AwakeningsBodyProps) {
  const { totals, unspentOverOneYear: old } = spent;
  const fiveYears = totals?.bands.find((b) => b.key === "5y")!.valueZat ?? null;
  const days = spent.counted === null ? 0 : daysBetween(spent.counted.from, spent.counted.to);
  // The counted line below says it; the API's notes are prose with code marks.
  const notes = spent.notes
    .filter((n) => !n.startsWith("Counted through"))
    .map((n) => n.replace(/`/g, ""));
  return (
    <>
      <p className="mt-4 text-xs text-ink-faint">
        {spent.counted === null ? (
          "No whole day is counted yet."
        ) : (
          <>
            {/* A date never breaks across lines; the window's length is said, since a month-aligned
                or still-filling window differs from its chip. */}
            Whole days counted: <span className="whitespace-nowrap">{spent.counted.from}</span> to{" "}
            <span className="whitespace-nowrap">{spent.counted.to}</span> ·{" "}
            <span className="whitespace-nowrap">
              {formatCount(daysBetween(spent.counted.from, spent.counted.to))} days
            </span>
          </>
        )}
      </p>

      <StatGrid columns={3} className="mt-3">
        <StatCard
          label="REVIVED · 1Y+"
          value={totals === null ? <Unmeasured /> : zec(totals.valueZat)}
          sub={
            totals === null || days === 0 ? undefined : `about ${zec(totals.valueZat / days)} a day`
          }
        />
        <StatCard
          label="5+ YEARS OLD"
          value={totals === null || fiveYears === null ? <Unmeasured /> : zec(fiveYears)}
          sub={
            totals !== null && fiveYears !== null && totals.valueZat > 0
              ? `${formatSharePct((100 * fiveYears) / totals.valueZat)} of revived`
              : undefined
          }
        />
        <StatCard
          label="STILL UNSPENT 1+ YEAR"
          value={old === null ? <Unmeasured /> : zec(old.valueZat)}
          sub={
            old === null || old.totalZat === 0
              ? undefined
              : `${formatSharePct((100 * old.valueZat) / old.totalZat)} of transparent ZEC, now`
          }
        />
      </StatGrid>

      {/* Without this, ALL reads as a contradiction: ten years of revivals exceed the supply. */}
      <p className="mt-3 text-xs text-ink-faint">
        A coin counts each time it moves after a year or more at rest, change included, so a long
        window can add up to more than all transparent ZEC.
      </p>

      {notes.length === 0 ? null : (
        <ul className="mt-3 space-y-1 text-xs text-ink-faint">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}

      <div className="mt-6 grid gap-3 *:min-w-0 lg:grid-cols-2">
        {totals === null ? (
          <Panel title="SPENT, BY AGE">
            <Unmeasured />
          </Panel>
        ) : (
          <AgeBandPanel
            title="SPENT, BY AGE"
            totalZat={totals.valueZat}
            caption="How old the coins were on the day they moved. Shares are of this total."
            bands={totals.bands}
          />
        )}
        {old === null ? (
          <Panel title="STILL UNSPENT, BY AGE">
            <Unmeasured />
          </Panel>
        ) : (
          <AgeBandPanel
            title="STILL UNSPENT, BY AGE"
            totalZat={old.valueZat}
            caption={`At block ${formatCount(old.height)}. Shares are of this total.`}
            bands={old.bands}
          />
        )}
      </div>

      <Panel
        title={spent.interval === "month" ? "SPENT, BY MONTH" : "SPENT, BY DAY"}
        className="mt-6"
      >
        <AwakeningsChart points={spent.points} interval={spent.interval} />
      </Panel>

      <div className="mt-6 mb-10 max-w-[90ch] text-xs leading-relaxed text-ink-faint">
        <p className="microlabel mb-2 text-ink-faint">HOW THIS IS COUNTED</p>
        <ul className="list-disc space-y-1 ps-4">
          <li>
            A coin is a transparent output. Its age is the time from the block that created it to
            the block that spent it, in the coin-age chart&apos;s bands.
          </li>
          <li>The whole output counts, even when most of it returns to the sender as change.</li>
          <li>
            Spent is not sold. Anyone moving their own old coins between their own addresses,
            exchanges included, spends them.
          </li>
        </ul>
      </div>
    </>
  );
}
