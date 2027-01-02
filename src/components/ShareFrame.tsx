import type { ReactNode } from "react";
import { isTestnet } from "@/lib/network";

/** The frame's width in CSS px, and what its padding leaves for a drawing. */
export const SHARE_WIDTH = 600;
export const SHARE_INNER_WIDTH = 556;
/** How tall a plot stands on it: the sheet then has the shape a post shows whole. */
export const SHARE_PLOT_PX = 220;

/** A date, with its time when it has one: it stays on one line, never broken at a hyphen. */
const DATE =
  /(\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2} UTC)?|(?:\d{1,2} )?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{4})/;

const unbrokenDates = (text: string) =>
  text.split(DATE).map((part, i) =>
    i % 2 === 1 ? (
      <span key={i} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );

export interface ShareFrameProps {
  title: string;
  /** One line: what is measured and over which days. */
  sub: string;
  /** What the figure would be misread without, and the day or block it was read at. */
  note: string;
  /** The page that holds the same figures, as a reader would type it. */
  page: string;
  children: ReactNode;
}

/**
 * The sheet an image is taken from: it leaves the site, so it carries its own title, days, caveat
 * and source. `share-frame` gives it the default green whatever theme the reader has chosen.
 *
 * Only what `lib/share-image` can draw may be used in it: no gradient, shadow or transform.
 */
export function ShareFrame({ title, sub, note, page, children }: ShareFrameProps) {
  return (
    <div className="share-frame relative w-[600px] bg-bg p-[22px] font-mono text-ink">
      <div className="absolute inset-[9px] rounded-md border border-edge" />
      <p className="text-[21px] leading-tight font-extrabold text-ink-bright">{title}</p>
      <p className="mt-1 text-[13px] leading-snug text-ink-dim">
        {unbrokenDates(isTestnet ? `Zcash testnet · ${sub}` : sub)}
      </p>
      <div className="mt-3">{children}</div>
      <div className="mt-3 flex items-end justify-between gap-4 border-t border-edge-faint pt-2.5">
        <p className="text-[11px] leading-snug text-ink-faint">{unbrokenDates(note)}</p>
        <div className="shrink-0 text-right">
          <p className="flex items-center justify-end gap-0.5 text-[15px] leading-none font-extrabold text-green">
            ./shieldedscan
            <span className="h-[14px] w-[8px] bg-green" />
          </p>
          <p className="mt-1 text-[11px] leading-none text-ink-dim">{page}</p>
        </div>
      </div>
    </div>
  );
}
