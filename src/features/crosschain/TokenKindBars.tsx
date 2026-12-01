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
 * is one image with its shares spoken; the exact totals sit beside it as text.
 */
export function TokenKindBars({ arriving, leaving }: TokenKindBarsProps) {
  return (
    <div>
      <KindBar label="ARRIVING" kinds={arriving} />
      <KindBar label="LEAVING" kinds={leaving} />
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-dim">
        {TOKEN_KINDS.map((kind) => (
          <li key={kind} className="inline-flex items-center gap-1.5">
            <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" aria-hidden>
              <rect
                width="10"
                height="10"
                rx="2"
                className={TOKEN_KIND_CLASSES[kind]}
                fill="currentColor"
              />
            </svg>
            {TOKEN_KIND_LABELS[kind]}
          </li>
        ))}
      </ul>
    </div>
  );
}

function KindBar({ label, kinds }: { label: string; kinds: Record<TokenKind, number> }) {
  const total = sum(kinds);
  const widths = TOKEN_KINDS.map((kind) => (total > 0 ? (kinds[kind] / total) * 100 : 0));
  // Each part starts where the ones before it end.
  const parts = TOKEN_KINDS.map((kind, i) => ({
    kind,
    x: widths.slice(0, i).reduce((s, w) => s + w, 0),
    width: widths[i] ?? 0,
  }));
  const spoken = parts
    .filter((p) => p.width > 0)
    .map((p) => `${TOKEN_KIND_LABELS[p.kind]} ${formatSharePct(p.width, 0)}`)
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
              className={TOKEN_KIND_CLASSES[p.kind]}
              fill="currentColor"
            >
              <title>{`${TOKEN_KIND_LABELS[p.kind]} ${formatSharePct(p.width)}`}</title>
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
