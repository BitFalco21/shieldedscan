import {
  compareVersionsDesc,
  upgradeCountdown,
  type NetPeerSoftware,
  type NodeSoftware,
} from "@/domain";
import { Badge } from "@/components/Badge";
import { Panel } from "@/components/Panel";
import { formatCount } from "@/lib/format";
import { netPct } from "../net-format";

export interface PeerSoftwarePanelProps {
  software: NodeSoftware;
  /** Null when our node could not be read. */
  peers: NetPeerSoftware | null;
  /** Our index's tip, for which of the peers' releases have a stop ahead; null without it. */
  tipHeight: number | null;
}

const SHOWN = 4;

/**
 * This client among our own node's peers, by the user agent each reported to it. It includes
 * nodes that only connect out, which no crawler reaches, so it is a second view rather than a
 * larger count: one node's peers, labelled as such and never added to a crawl figure. A node
 * whose peers classify to no client at all draws no panel.
 */
export function PeerSoftwarePanel({ software, peers, tipHeight }: PeerSoftwarePanelProps) {
  // No peer classified to any client: nothing to say about this one, so no panel at all.
  if (peers !== null && peers.reported === 0) return null;
  return (
    <Panel title="seen from our node" action={<Badge tone="outline">ours</Badge>} fill>
      {peers === null ? (
        <p className="text-xs text-ink-faint">Our node could not be read just now.</p>
      ) : (
        <PeerRows software={software} peers={peers} tipHeight={tipHeight} />
      )}
    </Panel>
  );
}

function PeerRows({
  software,
  peers,
  tipHeight,
}: {
  software: NodeSoftware;
  peers: NetPeerSoftware;
  tipHeight: number | null;
}) {
  const mine = peers.releases.filter((r) => r.client === software.client);
  const total = mine.reduce((s, r) => s + r.count, 0);
  const rows: Array<{ label: string; value: string; warn?: boolean }> = [
    {
      label: `${software.client} peers`,
      value: `${formatCount(total)} · ${netPct(total, peers.reported)}`,
    },
  ];
  if (software.slug === "zakura" && tipHeight !== null && total > 0) {
    const c = upgradeCountdown(
      mine.map((r) => ({ version: r.version, nodes: r.count, behindTip: 0, tipUnknown: 0 })),
      tipHeight,
    );
    if (c.sooner.byHeight !== null) {
      rows.push({
        label: `on releases stopping by ${formatCount(c.sooner.byHeight)}`,
        value: `${formatCount(c.sooner.nodes)} · ${netPct(c.sooner.nodes, total)}`,
        warn: true,
      });
    }
    if (c.latest !== null) {
      rows.push({
        label: `on releases stopping at ${formatCount(c.latest.stopHeight)}`,
        value: formatCount(c.atLatest.nodes),
      });
    }
    const own = mine
      .filter((r) => r.version?.endsWith("-modified"))
      .reduce((s, r) => s + r.count, 0);
    if (own > 0) rows.push({ label: "own builds (-modified)", value: formatCount(own) });
  } else {
    const top = [...mine]
      .sort((a, b) => b.count - a.count || compareVersionsDesc(a.version ?? "", b.version ?? ""))
      .slice(0, SHOWN);
    for (const r of top) {
      rows.push({ label: `on ${r.version ?? "no version"}`, value: formatCount(r.count) });
    }
  }
  return (
    <>
      <p className="mb-3 text-xs text-ink-dim">
        Our own node&apos;s {formatCount(peers.count)} peers, including nodes that only connect out
        and no crawler can reach. One node&apos;s view, never added to the counts above.
      </p>
      <dl className="net-kv grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 text-[13px]">
        {rows.map((r) => (
          <div key={r.label} className="contents">
            <dt>{r.label}</dt>
            <dd className={r.warn ? "text-warn" : ""}>{r.value}</dd>
          </div>
        ))}
      </dl>
      {peers.reported < peers.count ? (
        <p className="mt-3 text-xs text-ink-faint">
          {formatCount(peers.count - peers.reported)} of {formatCount(peers.count)} peers reported
          no software.
        </p>
      ) : null}
    </>
  );
}
