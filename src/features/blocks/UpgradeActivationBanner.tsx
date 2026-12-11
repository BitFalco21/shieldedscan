import type { UpgradeActivation, UpgradeLink } from "@/domain";
import Link from "@/components/Link";

export interface UpgradeActivationBannerProps {
  upgrade: Pick<UpgradeActivation, "name" | "summary">;
  /** Pages that say more, already limited to the ones this network serves. */
  links: readonly UpgradeLink[];
  className?: string;
}

/**
 * The note on a network upgrade's activation block: which upgrade, and what it introduced.
 *
 * Green-dim edge, no glow: an activation is a fact about the chain, not a warning, so it takes
 * the accent family rather than amber (charts and the testnet banner) or the warn tokens.
 */
export function UpgradeActivationBanner({
  upgrade,
  links,
  className = "",
}: UpgradeActivationBannerProps) {
  return (
    <section
      aria-labelledby="upgrade-activation"
      className={`flex flex-col gap-2 rounded-md border border-green-dim bg-panel px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 ${className}`.trim()}
    >
      <div className="min-w-0">
        <h2 id="upgrade-activation" className="text-sm text-ink-bright">
          <span className="text-green">{upgrade.name}</span> activated at this block
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-ink-dim">{upgrade.summary}</p>
      </div>
      {links.length > 0 ? (
        <nav aria-label={`More on ${upgrade.name}`} className="flex shrink-0 gap-4 text-xs">
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="whitespace-nowrap text-green hover:underline"
            >
              {link.label} →
            </Link>
          ))}
        </nav>
      ) : null}
    </section>
  );
}
