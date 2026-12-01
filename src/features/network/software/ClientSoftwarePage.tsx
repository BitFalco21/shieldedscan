import {
  upgradeCountdown,
  type BlockMarks,
  type NetPeerSoftware,
  type NodeSoftware,
  type NodeSoftwareProfile,
} from "@/domain";
import { ClientMark } from "@/components/ClientMark";
import { DataUnavailable } from "@/components/DataUnavailable";
import { PageHeader } from "@/components/PageHeader";
import { Panel } from "@/components/Panel";
import { ClientCaveats } from "./ClientCaveats";
import { ClientHeadline } from "./ClientHeadline";
import { ClientHosting } from "./ClientHosting";
import { ClientTabs } from "./ClientTabs";
import { ClientTiles } from "./ClientTiles";
import { MarkSharesChart } from "./MarkSharesChart";
import { PeerSoftwarePanel } from "./PeerSoftwarePanel";
import { PoolMarksTable } from "./PoolMarksTable";
import { ReleaseSharesChart } from "./ReleaseSharesChart";
import { UpgradeCountdown } from "./UpgradeCountdown";

export interface ClientSoftwarePageProps {
  software: NodeSoftware;
  /** The client's answering nodes; null when the crawl data could not be read. */
  profile: NodeSoftwareProfile | null;
  /** The last week's blocks by mark; null when the block read failed. */
  marks: BlockMarks | null;
  /** Our node's peers by software; null when our node could not be read. */
  peers: NetPeerSoftware | null;
}

const LEDE: Record<NodeSoftware["slug"], string> = {
  zakura:
    "A Zcash full node. Each release refuses to run past a block height written in its source, so operators upgrade about monthly. Zakura is a fork of Zebra.",
  zebra: "The Zcash Foundation's Zcash full node, written in Rust.",
  zcashd: "The original Zcash full node, from Electric Coin Company, now at end of life.",
};

/**
 * One node implementation: how many of the answering nodes run it and which releases, the blocks
 * its coinbase mark appears in, and, for Zakura, when each release stops. Every section renders on
 * its own read: a failed block read costs the block sections, a failed crawl read the node ones.
 */
export function ClientSoftwarePage({ software, profile, marks, peers }: ClientSoftwarePageProps) {
  const name = profile?.client ?? software.client;
  const countdown =
    software.slug === "zakura" && profile !== null && marks !== null
      ? upgradeCountdown(profile.releases, marks.tipHeight)
      : null;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5">
      <PageHeader
        breadcrumb={[
          { label: "network", href: "/network" },
          { label: "software", href: "/network/software" },
          { label: software.slug },
        ]}
        title={
          <span className="inline-flex items-center gap-3">
            <ClientMark client={software.client} size={32} />
            {name}
          </span>
        }
        lede={`${LEDE[software.slug]} We count the nodes our crawler reaches; the version is what each node says it runs.`}
      />
      <ClientTabs current={software.slug} />
      {profile === null ? (
        <DataUnavailable what={`The crawl record for ${name}`} />
      ) : (
        <>
          <ClientHeadline
            software={software}
            profile={profile}
            marks={marks}
            countdown={countdown}
          />
          <ClientTiles software={software} profile={profile} marks={marks} />
          {countdown !== null && marks !== null ? (
            <UpgradeCountdown
              countdown={countdown}
              marks={marks}
              windowSeconds={profile.windowSeconds}
            />
          ) : software.slug === "zakura" && marks === null ? (
            <DataUnavailable what="The block tip the countdown counts from" />
          ) : null}
        </>
      )}
      {marks === null ? (
        <DataUnavailable what="The last week's blocks" />
      ) : (
        <PoolMarksTable marks={marks} />
      )}
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <Panel title="releases in use" fill>
          {profile === null ? (
            <DataUnavailable what="The release record" inset />
          ) : (
            <ReleaseSharesChart slug={software.slug} client={name} history={profile.history} />
          )}
        </Panel>
        <Panel title="blocks by node mark" fill>
          <p className="mb-3 text-xs text-ink-dim">
            Weekly share. Blocks per week tripled at NU7, when blocks went from 75 s to 25 s.
          </p>
          {marks === null ? (
            <DataUnavailable what="The weekly block record" inset />
          ) : (
            <MarkSharesChart weeks={marks.weeks} />
          )}
        </Panel>
      </div>
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <PeerSoftwarePanel software={software} peers={peers} tipHeight={marks?.tipHeight ?? null} />
        {profile === null ? (
          <DataUnavailable what="The hosting record" />
        ) : (
          <ClientHosting profile={profile} />
        )}
      </div>
      <ClientCaveats />
    </div>
  );
}
