import type { TokenKind } from "@/domain";
import { TOKEN_KINDS } from "@/domain";
import { formatSharePct, formatZecWhole } from "@/lib/format";
import { TOKEN_KIND_CLASSES, TOKEN_KIND_LABELS } from "@/lib/token-kind-palette";
import { sum } from "./token-copy";

export interface TokenKindBarsProps {
  /** ZEC per kind arriving on Zcash: what was paid for ZEC. */
  arriving: Record<TokenKind, number>;
  /** ZEC per kind leaving Zcash: what ZEC became. */
  leaving: Record<TokenKind, number>;
}

/**
 * What ZEC was swapped for, by kind, one bar per direction, each against its own total.
 *
 * SVG with width attributes rather than inline styles, as `ShareBar` draws a proportion. Each bar
 * is one image with its shares spoken; each direction's ZEC total sits beside it as text, and the
 * legend states every kind's share of each direction, so a phone or a screenshot has the figures
 * and not only the shape. Pointing at a legend entry or a part fades the other kinds in both bars
 * and the legend (`.kind-bars` in the stylesheet, no script).
 */
export function TokenKindBars({ arriving, leaving }: TokenKindBarsProps) {
  const inTotal = sum(arriving);
  const outTotal = sum(leaving);
  const share = (part: number, total: number) =>
    total > 0 ? formatSharePct((part / total) * 100, 0) : "—";
  return (
    <div className="kind-bars">
      <KindBar label="ARRIVING" kinds={arriving} />
      <KindBar label="LEAVING" kinds={leaving} />
      <ul className="mt-3 grid gap-x-6 gap-y-1 text-xs text-ink-dim sm:grid-cols-2">
        {TOKEN_KINDS.map((kind) => (
          <li key={kind} className="flex items-center gap-1.5" data-kind-legend={kind}>
            <svg viewBox="0 0 10 10" className="h-2.5 w-2.5 shrink-0" aria-hidden>
              <rect
                width="10"
                height="10"
                rx="2"
                className={TOKEN_KIND_CLASSES[kind]}
                fill="currentColor"
              />
            </svg>
            <span>{TOKEN_KIND_LABELS[kind]}</span>
            <span className="ml-auto text-ink-faint tabular-nums sm:ml-2">
              {share(arriving[kind], inTotal)} in · {share(leaving[kind], outTotal)} out
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The smallest width a kind that carried anything is drawn at, in the bar's 100 units: a share
 * of 0.2% is a pixel and would read as absent beside a legend naming it. The extra comes out of
 * the largest part, which no reader measures to the pixel; the figures are in the legend.
 */
export const MIN_PART_UNITS = 1.5;

/** Drawn widths, in percent of the bar: every non-zero part at least `MIN_PART_UNITS`. */
export function drawnWidths(widths: readonly number[]): number[] {
  const raised = widths.map((w) => (w > 0 && w < MIN_PART_UNITS ? MIN_PART_UNITS : w));
  const extra = raised.reduce((s, w) => s + w, 0) - widths.reduce((s, w) => s + w, 0);
  if (extra <= 0) return raised;
  const largest = raised.indexOf(Math.max(...raised));
  return raised.map((w, i) => (i === largest ? Math.max(w - extra, 0) : w));
}

function KindBar({ label, kinds }: { label: string; kinds: Record<TokenKind, number> }) {
  const total = sum(kinds);
  const widths = TOKEN_KINDS.map((kind) => (total > 0 ? (kinds[kind] / total) * 100 : 0));
  const drawn = drawnWidths(widths);
  // Each part starts where the ones before it end.
  const parts = TOKEN_KINDS.map((kind, i) => ({
    kind,
    x: drawn.slice(0, i).reduce((s, w) => s + w, 0),
    width: drawn[i] ?? 0,
    share: widths[i] ?? 0,
  }));
  const spoken = parts
    .filter((p) => p.share > 0)
    .map((p) => `${TOKEN_KIND_LABELS[p.kind]} ${formatSharePct(p.share, 0)}`)
    .join(", ");

  return (
    <div className="my-2 grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 sm:grid-cols-[6rem_minmax(0,1fr)_8rem]">
      <span className="microlabel">{label}</span>
      <svg
        viewBox="0 0 100 6"
        preserveAspectRatio="none"
        className="h-4 w-full"
        role="img"
        aria-label={
          total > 0 ? `${label.toLowerCase()}: ${spoken}` : `${label.toLowerCase()}: none`
        }
        data-kind-bar={label.toLowerCase()}
      >
        <rect width="100" height="6" rx="1" className="text-edge-faint" fill="currentColor" />
        {parts.map((p) =>
          p.width > 0 ? (
            <rect
              key={p.kind}
              x={p.x}
              width={p.width}
              height="6"
              data-kind={p.kind}
              className={TOKEN_KIND_CLASSES[p.kind]}
              fill="currentColor"
            >
              <title>{`${TOKEN_KIND_LABELS[p.kind]} ${formatSharePct(p.share)}`}</title>
            </rect>
          ) : null,
        )}
      </svg>
      <span className="col-start-2 text-xs text-ink-dim tabular-nums sm:col-start-auto sm:text-right">
        {formatZecWhole(total)}
      </span>
    </div>
  );
}
