import { HOSTING_MARKS } from "@/components/hosting-marks.generated";
import { hostingProviderOf } from "@/components/hosting-providers";

export interface HostingMarkProps {
  /** The hosting network's organisation name as GeoLite2 gives it; null when none was found. */
  org: string | null;
  /** Rendered size in px, square. */
  size?: number;
}

/**
 * A hosting provider's logo before its network's name: the simple-icons mark (CC0) in the
 * provider's colour, from `brand-host-*`; a neutral dot for an organisation no provider pattern
 * matches, never a guessed logo. Decorative: the name beside it is what a screen reader hears.
 */
export function HostingMark({ org, size = 14 }: HostingMarkProps) {
  const slug = hostingProviderOf(org);
  const mark = slug === null ? undefined : HOSTING_MARKS[slug];
  if (slug === null || mark === undefined) {
    return (
      <svg
        viewBox="0 0 24 24"
        width={size}
        height={size}
        aria-hidden
        focusable="false"
        className="shrink-0 text-ink-faint"
        data-host-mark="none"
      >
        <circle cx="12" cy="12" r="4" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden
      focusable="false"
      className={`shrink-0 brand-host-${slug}`}
      data-host-mark={slug}
    >
      <path d={mark.d} fill="currentColor" />
    </svg>
  );
}
