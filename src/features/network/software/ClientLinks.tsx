import { NODE_SOFTWARE, type NetSummary } from "@/domain";
import { ClientMark } from "@/components/ClientMark";
import Link from "@/components/Link";
import { formatCount } from "@/lib/format";
import { netPct } from "../net-format";

export interface ClientLinksProps {
  summary: NetSummary;
}

/**
 * The way into each implementation's own page, with how many answering nodes run it, so the
 * software tab is the hub the three pages hang off.
 */
export function ClientLinks({ summary }: ClientLinksProps) {
  return (
    <nav aria-label="Node software pages" className="grid gap-3 sm:grid-cols-3">
      {NODE_SOFTWARE.map((s) => {
        const nodes = summary.clients.find((c) => c.client === s.client)?.numerator ?? 0;
        return (
          <Link
            key={s.slug}
            href={`/network/software/${s.slug}`}
            className="panel flex items-center gap-3 px-4 py-3 hover:border-edge-strong"
          >
            <ClientMark client={s.client} size={24} />
            <span className="min-w-0 flex-1">
              <span className="block text-ink-bright">{s.client}</span>
              <span className="block text-xs text-ink-dim tabular-nums">
                {formatCount(nodes)} nodes · {netPct(nodes, summary.reachable)}
              </span>
            </span>
            <span aria-hidden className="text-green">
              →
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
