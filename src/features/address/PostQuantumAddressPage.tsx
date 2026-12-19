import Link from "@/components/Link";
import type { PostQuantumAddress, Transaction } from "@/domain";
import { BONSAI_SIGNING_BUDGET, everyKeySigns, signingBudgetUsedPct } from "@/domain";
import { Badge } from "@/components/Badge";
import { CopyButton } from "@/components/CopyButton";
import { FactGrid } from "@/components/FactGrid";
import { HashLink } from "@/components/HashLink";
import { InfoTip } from "@/components/InfoTip";
import { PageHeader } from "@/components/PageHeader";
import { Panel } from "@/components/Panel";
import { ShareBar } from "@/components/ShareBar";
import { StatCard } from "@/components/StatCard";
import { StatGrid } from "@/components/StatGrid";
import { AddressHistory, ZecFigure } from "./AddressHistory";
import { formatCount, formatSharePct, formatUtc, formatZatUsd, shortHash } from "@/lib/format";

export interface PostQuantumAddressPageProps {
  info: PostQuantumAddress;
  /**
   * The lock's canonical address, a `tu` address holding the post-quantum receiver alone. Every
   * transaction entry paying this lock is written at it, so the history is matched on it. It
   * differs from `info.address` when the address also carries an Orchard receiver.
   */
  canonicalAddress: string;
  /** Whether the address also carries an Orchard receiver, read off its decoded receivers. */
  hasOrchard: boolean;
  /** The address's own expiry (ZIP 316 revision 2), when it carries one. */
  expiry: { height: number | null; time: number | null } | null;
  /** This page of history; null when it could not be read. */
  txs: Transaction[] | null;
  /** The tip timestamp; null when it could not be read, in which case `txs` is null too. */
  now: number | null;
  newerHref: string | null;
  olderHref: string | null;
  newestHref: string | null;
  oldestHref: string | null;
  /** Null when the price feed is cold: the dollar lines drop silently, as on a transparent page. */
  priceUsd: number | null;
}

const SIGNING_HINT =
  `Every spend on chain carries a signature from each key it needs, so for a key that signs every spend the count is a floor: ` +
  `signatures a wallet made for transactions never mined are not seen. ` +
  `An address that needs only some of its keys does not say which signed how often. ` +
  `A post-quantum (Bonsai) key keeps its full security for ${formatCount(BONSAI_SIGNING_BUDGET.regular)} signatures, ` +
  `or ${formatCount(BONSAI_SIGNING_BUDGET.highVolume)} for a high-volume key (ZIP 274, draft). This explorer does not read ` +
  `which kind a key is, so the bar measures against the smaller.`;

/** The address's own expiry: wallets stop paying it after this block or time (ZIP 316 r2). */
function expiryText(expiry: { height: number | null; time: number | null }): string {
  const parts = [
    expiry.height === null ? null : `block\u00a0${formatCount(expiry.height)}`,
    expiry.time === null ? null : formatUtc(expiry.time),
  ].filter((p): p is string => p !== null);
  return `Wallets stop paying this address after ${parts.join(" or ")}.`;
}

function seen(point: PostQuantumAddress["firstSeen"]) {
  if (point === null) return <span className="text-ink-faint">never paid yet</span>;
  return (
    <span title={formatUtc(point.timestamp)}>
      <Link
        href={`/block/${point.height}`}
        className="whitespace-nowrap text-green tabular-nums hover:underline"
      >
        #{formatCount(point.height)}
      </Link>{" "}
      <span className="whitespace-nowrap text-ink-dim">
        {formatUtc(point.timestamp).slice(0, 10)}
      </span>
    </span>
  );
}

/**
 * A post-quantum transparent address (ZIP 273, NU8). Public like any transparent address, so the
 * page is a transparent page's: balances, history and what each transaction did to it. Two things
 * are its own: the lock its outputs carry, and how many signatures its key has spent.
 */
export function PostQuantumAddressPage({
  info,
  canonicalAddress,
  hasOrchard,
  expiry,
  txs,
  now,
  priceUsd,
  newerHref,
  olderHref,
  newestHref,
  oldestHref,
}: PostQuantumAddressPageProps) {
  const alsoOrchard = hasOrchard;
  const usedPct = signingBudgetUsedPct(info.spendCount);
  const policy = info.policy ?? null;
  return (
    <>
      <PageHeader
        breadcrumb={[{ label: "HOME", href: "/" }, { label: "POST-QUANTUM ADDRESS" }]}
        titleVariant="identifier"
        title={
          <>
            <span>{info.address}</span>
            <CopyButton value={info.address} label="address" />
          </>
        }
        meta={
          <span className="flex flex-col items-start gap-2">
            <Badge tone="bright">POST-QUANTUM</Badge>
            {info.address !== canonicalAddress ? (
              <span className="max-w-2xl text-xs leading-relaxed text-ink-dim">
                {alsoOrchard
                  ? "This address also has an Orchard receiver, whose payments are private. Below is its post-quantum receiver, "
                  : "Below is its post-quantum receiver, "}
                written on chain as{" "}
                <HashLink value={canonicalAddress} href={`/address/${canonicalAddress}`} edge={8} />
                .
              </span>
            ) : null}
            {expiry ? <span className="text-xs text-ink-dim">{expiryText(expiry)}</span> : null}
          </span>
        }
        lede="A post-quantum transparent address (NU8). Its balance and history are public, like any transparent address, and its coins can only be spent with a post-quantum signature."
      />
      <StatGrid columns={3}>
        <StatCard
          label="BALANCE"
          value={<ZecFigure zat={info.balanceZat} />}
          sub={priceUsd === null ? undefined : formatZatUsd(info.balanceZat, priceUsd)}
        />
        <StatCard
          label="TOTAL RECEIVED"
          value={<ZecFigure zat={info.totalReceivedZat} />}
          sub={
            priceUsd === null
              ? undefined
              : `${formatZatUsd(info.totalReceivedZat, priceUsd)} at today's price`
          }
        />
        <StatCard
          label="TOTAL SENT"
          value={<ZecFigure zat={info.totalSentZat} />}
          sub={
            priceUsd === null
              ? undefined
              : `${formatZatUsd(info.totalSentZat, priceUsd)} at today's price`
          }
        />
      </StatGrid>
      <FactGrid
        className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4"
        facts={[
          { label: "TRANSACTIONS", value: formatCount(info.txCount) },
          { label: "FIRST SEEN", value: seen(info.firstSeen) },
          { label: "LAST SEEN", value: seen(info.lastSeen) },
          {
            label: "LOCK",
            value: (
              <span className="inline-flex items-center font-mono" title={info.lock}>
                {shortHash(info.lock, 4)}
                <CopyButton value={info.lock} label="lock" />
              </span>
            ),
            hint: "The 32-byte commitment every output paying this address carries on chain (ZIP 273). The address is this lock, encoded.",
          },
        ]}
      />
      <Panel
        title="SIGNING BUDGET"
        className="mt-3"
        hint={<InfoTip text={SIGNING_HINT} label="the signing budget" />}
      >
        {policy && !everyKeySigns(policy) ? (
          <p className="text-sm text-ink">
            <span className="text-lg text-ink-bright tabular-nums">
              {formatCount(info.spendCount)}
            </span>{" "}
            {info.spendCount === 1 ? "spend" : "spends"} on chain. Spending takes{" "}
            <span className="tabular-nums">
              {policy.required} of {policy.keys.length}
            </span>{" "}
            keys, and each key has its own budget of{" "}
            <span className="tabular-nums">{formatCount(BONSAI_SIGNING_BUDGET.regular)}</span>{" "}
            signatures.
          </p>
        ) : (
          <>
            <p className="text-sm text-ink">
              <span className="text-lg text-ink-bright tabular-nums">
                {formatCount(info.spendCount)}
              </span>{" "}
              {info.spendCount === 1 ? "spend" : "spends"} on chain, so at least{" "}
              <span className="tabular-nums">{formatCount(info.spendCount)}</span> of{" "}
              {policy && policy.keys.length > 1 ? "each key's" : "a regular key's"}{" "}
              <span className="tabular-nums">{formatCount(BONSAI_SIGNING_BUDGET.regular)}</span>{" "}
              signatures{" "}
              <span className="text-ink-dim tabular-nums">({formatSharePct(usedPct, 2)})</span>
            </p>
            <ShareBar pct={usedPct} className="mt-3 h-1.5 w-full" fillClassName="text-green" />
          </>
        )}
        <p className="mt-3 text-xs leading-relaxed text-ink-dim">
          Move funds to a new address well before a key runs out.
        </p>
      </Panel>
      <AddressHistory
        address={canonicalAddress}
        txs={txs}
        now={now}
        newerHref={newerHref}
        olderHref={olderHref}
        newestHref={newestHref}
        oldestHref={oldestHref}
      />
    </>
  );
}
