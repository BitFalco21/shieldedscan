import type { ReactNode } from "react";

import Link from "@/components/Link";
import type { WalletServerReport, WalletServerRun } from "@/domain";
import { formatCount } from "@/lib/format";
import { LastCheck } from "./LastCheck";
import { othersText } from "./wallet-server-text";

export interface WalletServersHeroProps {
  report: WalletServerReport;
  run: WalletServerRun;
}

/** How many servers sent everything, how the others did, and which check that was. */
export function WalletServersHero({ report, run }: WalletServersHeroProps) {
  const complete = report.servers.filter((s) => s.state === "complete").length;
  const discarded = report.discardedSince;
  return (
    <section
      aria-label="The newest check"
      className="panel grid items-center gap-6 p-4 sm:p-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:gap-10"
    >
      <div>
        <p className="text-5xl font-bold tracking-tight text-ink-bright tabular-nums sm:text-6xl">
          {complete}
          <span className="font-normal text-ink-dim"> of </span>
          {report.servers.length}{" "}
        </p>
        <p className="mt-3 max-w-lg text-base text-ink">
          servers sent us every shielded transaction, unchanged and in order. {othersText(report)}
        </p>
      </div>
      <dl className="text-sm">
        <Fact label="Last check">
          <LastCheck finishedAt={run.finishedAt} asOf={report.asOf} />
        </Fact>
        <Fact label="Newest block compared">
          <Link href={`/block/${run.toHeight}`} className="text-green hover:underline">
            {formatCount(run.toHeight)}
          </Link>
        </Fact>
        <Fact label="Checks in the last 24 hours">{formatCount(report.dayChecks.length)}</Fact>
        {discarded === 0 ? null : (
          <p className="pt-2.5 text-xs text-warn">
            {discarded === 1
              ? "A newer check was thrown out"
              : `${formatCount(discarded)} newer checks were thrown out`}
            : the fault may be on our side, so they judge nobody.
          </p>
        )}
      </dl>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-b border-edge-faint py-2.5 last:border-b-0">
      <dt className="text-ink-dim">{label}</dt>
      <dd className="text-right text-ink-bright tabular-nums">{children}</dd>
    </div>
  );
}
