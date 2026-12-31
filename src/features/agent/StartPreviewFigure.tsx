import { ChartThumbnail } from "@/components/ChartThumbnail";
import { EcosystemLogo } from "@/components/EcosystemLogo";
import { ShareBar } from "@/components/ShareBar";
import { coinTicker } from "@/lib/network";
import type { StartPreview } from "./start-previews";

export interface StartPreviewFigureProps {
  preview: StartPreview;
}

/** What the rows count, under them. A phone's card has no room here and carries it in its text. */
const Note = ({ text }: { text: string }) => (
  <span className="zeno-wide col-span-full mt-0.5 truncate text-[11px] text-ink-faint">{text}</span>
);

/**
 * A start card's figures in miniature. On a phone the card is a row and this is a small box beside
 * the question, so names, bars and units wait for the wide card (`zeno-wide`).
 */
export function StartPreviewFigure({ preview }: StartPreviewFigureProps) {
  switch (preview.form) {
    case "bars":
      return (
        // One grid where the bars show, so they start and end together whatever the names.
        <span className="zeno-rows @3xl:grid @3xl:grid-cols-[minmax(0,1fr)_3.5rem_auto] @3xl:content-center @3xl:items-center @3xl:gap-x-2.5">
          {preview.rows.map((row) => (
            <span key={row.name} className="flex items-center justify-between gap-2 @3xl:contents">
              <span className="flex min-w-0 items-center gap-2">
                {row.logo === null ? (
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-edge text-[10px] leading-none text-ink-dim">
                    {row.name.charAt(0)}
                  </span>
                ) : (
                  <EcosystemLogo logo={row.logo} />
                )}
                <span className="zeno-wide min-w-0 truncate text-ink-dim">{row.name}</span>
              </span>
              {/* Only where the card leaves it a length worth comparing. */}
              <span className="hidden @3xl:block">
                <ShareBar pct={row.bar} className="h-1.5 w-full" fillClassName="text-green-dim" />
              </span>
              <span className="text-right whitespace-nowrap text-ink">{row.value}</span>
            </span>
          ))}
          {preview.note !== undefined && <Note text={preview.note} />}
        </span>
      );
    case "chart":
      // Out of the flow, or the drawing's own proportions would set the card's height.
      return (
        <span className="relative w-full">
          <ChartThumbnail thumb={preview.thumb} className="absolute inset-0 h-full" />
        </span>
      );
    case "figure":
      return (
        <span className="flex w-full flex-col justify-center gap-1.5 tabular-nums @xl:gap-2.5">
          <span className="zeno-bigfig text-green">
            {preview.value}
            <span className="zeno-wide ml-2 text-[0.45em] text-ink-dim">{coinTicker}</span>
          </span>
          <ShareBar pct={preview.pct} className="h-1.5 w-full" fillClassName="text-green-dim" />
          <span className="zeno-wide text-xs text-ink-dim">{preview.note}</span>
        </span>
      );
    case "pairs": {
      // An amount to the zatoshi leaves a narrower card no room for its day.
      const long = preview.rows.some((row) => row.value.length > 12);
      return (
        <span className="zeno-rows">
          {preview.rows.map((row, i) => (
            <span
              key={i}
              className="flex items-baseline justify-between gap-2 border-edge-faint @xl:border-t @xl:pt-0.5 @xl:first:border-0"
            >
              <span
                className={`hidden whitespace-nowrap text-ink-dim ${long ? "@3xl:inline" : "@xl:inline"}`}
              >
                {row.name}
              </span>
              <span className="whitespace-nowrap text-ink">{row.value}</span>
            </span>
          ))}
          {preview.note !== undefined && <Note text={preview.note} />}
        </span>
      );
    }
  }
}
