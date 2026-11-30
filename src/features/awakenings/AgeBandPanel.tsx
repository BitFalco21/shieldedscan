import { WOKEN_BANDS, type WokenBandKey } from "@/domain/awakenings";
import { Panel } from "@/components/Panel";
import { ShareBar } from "@/components/ShareBar";
import { AGE_BAND_CLASS } from "@/features/charts/coin-age-series";
import { formatCount, formatSharePct, formatZecBalance } from "@/lib/format";

export interface AgeBandPanelProps {
  title: string;
  /** The panel's total, stated above its rows; the rows' shares are of it. */
  totalZat: number;
  /** A line under the total: what it is measured against. */
  caption?: string;
  bands: { key: WokenBandKey; valueZat: number }[];
}

const LABEL = Object.fromEntries(WOKEN_BANDS.map((b) => [b.key, b.label])) as Record<
  WokenBandKey,
  string
>;

/** A total split by age band, one row per band in the coin-age colours, each with its share. */
export function AgeBandPanel({ title, totalZat, caption, bands }: AgeBandPanelProps) {
  return (
    <Panel title={title}>
      <p className="font-mono text-lg text-ink-bright">{formatZecBalance(totalZat)}</p>
      {caption === undefined ? null : <p className="mt-1 text-xs text-ink-faint">{caption}</p>}
      <div className="mt-2 divide-y divide-edge-faint">
        {/* The bands as given: the adapter guarantees all four, so nothing is filled in here. */}
        {bands.map((b) => {
          const zat = b.valueZat;
          const pct = totalZat > 0 ? (100 * zat) / totalZat : null;
          return (
            <div key={b.key} className="py-2">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="inline-flex min-w-0 items-center gap-2 text-ink-dim">
                  <span
                    aria-hidden
                    className={`h-2.5 w-2.5 shrink-0 rounded-sm bg-current ${AGE_BAND_CLASS[b.key]}`}
                  />
                  <span className="truncate">
                    {/* A phone row has no room for the long form beside a seven-digit figure. */}
                    <span className="sm:hidden">{b.key === "5y" ? "5+ years" : LABEL[b.key]}</span>
                    <span className="hidden sm:inline">{LABEL[b.key]}</span>
                  </span>
                </span>
                <span className="flex shrink-0 items-baseline gap-2">
                  <span
                    className="font-mono whitespace-nowrap text-ink-bright"
                    title={`${formatCount(zat)} zatoshi`}
                  >
                    {formatZecBalance(zat)}
                  </span>
                  <span className="w-12 text-right font-mono text-xs text-ink-faint">
                    {pct === null ? "" : formatSharePct(pct)}
                  </span>
                </span>
              </div>
              <ShareBar
                pct={pct}
                className="mt-1 h-1 w-full"
                fillClassName={AGE_BAND_CLASS[b.key]}
              />
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
