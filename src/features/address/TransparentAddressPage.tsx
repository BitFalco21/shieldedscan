import type { ReactNode } from "react";
import type { AddressFlag, Transaction, TransparentAddress } from "@/domain";
import { addressLabel, miningPoolOf } from "@/domain";
import { CopyButton } from "@/components/CopyButton";
import { PageHeader } from "@/components/PageHeader";
import { AddressLabelMark } from "@/components/AddressLabelMark";
import { MiningPoolMark } from "@/components/MiningPoolMark";
import { StatCard } from "@/components/StatCard";
import { StatGrid } from "@/components/StatGrid";
import { AddressHistory, ZecFigure } from "./AddressHistory";
import { formatZatUsd } from "@/lib/format";

export interface TransparentAddressPageProps {
  info: TransparentAddress;
  /** This page of history; null when it could not be read (the history, or the tip it needs). */
  txs: Transaction[] | null;
  /** The tip timestamp; null when it could not be read, in which case `txs` is null too. */
  now: number | null;
  /**
   * Keyset controls: the history is served by an index seek that knows no total, so the page
   * shows no ordinal.
   */
  newerHref: string | null;
  olderHref: string | null;
  newestHref: string | null;
  oldestHref: string | null;
  /**
   * Null when the price feed is cold. A null drops the dollar line SILENTLY rather than
   * printing "unavailable" three times across one row — the ZEC figure is the fact here
   * and the conversion a convenience, which is the same trade `TxDetailPage` makes.
   */
  priceUsd: number | null;
}

/**
 * The name tag, and the theft flag when there is one — the header's facts line.
 *
 * The name sits under the address rather than replacing it, unlike `/tx`: a reader lands here
 * to see the address itself, so the name is a note about the page's subject. The labelling
 * basis is recorded per entry, not printed. A mining pool's payout address carries the pool's
 * logo in place of the tag glyph.
 *
 * The flag is warn ink, not the accent: green is this site's privacy signal, and a theft flag
 * is a warning. It names who flagged it and links to their post, so the claim is theirs and
 * checkable rather than stated in this site's voice.
 */
function AddressNotes({ name, mark, flag }: { name: string; mark: ReactNode; flag?: AddressFlag }) {
  return (
    <span className="flex flex-col items-start gap-3">
      <span
        data-name-tag
        className="inline-flex items-center gap-1.5 rounded-sm border border-edge px-2 py-0.5 text-xs text-ink-dim"
      >
        {mark}
        {name}
      </span>
      {flag ? (
        <span
          data-address-flag
          className="block max-w-xl rounded-sm border border-warn-edge bg-warn-wash px-3 py-2 text-xs text-ink"
        >
          This address was flagged by{" "}
          <a
            href={flag.href}
            rel="noreferrer"
            target="_blank"
            className="group text-warn underline underline-offset-2 hover:text-ink-bright"
          >
            <span>{flag.by}</span>{" "}
            <span aria-hidden className="font-extrabold">
              ↗
            </span>
            <span className="sr-only"> (opens a new tab)</span>
          </a>
          .
        </span>
      ) : null}
    </span>
  );
}

export function TransparentAddressPage({
  info,
  txs,
  now,
  priceUsd,
  newerHref,
  olderHref,
  newestHref,
  oldestHref,
}: TransparentAddressPageProps) {
  const label = addressLabel(info.address);
  // An address's own page is one place a pool's name applies; see `AddressLink`'s `asMiner`.
  const miningPool = miningPoolOf(info.address);
  return (
    <>
      {/* The address is the one string here a visitor will want to paste elsewhere, and it is
          too long to select by hand without error — hence the copy button inside the title. */}
      {/* The kind is the last crumb, with no eyebrow under it, so the title sits where /tx's
          and /block's do. */}
      <PageHeader
        breadcrumb={[{ label: "HOME", href: "/" }, { label: "TRANSPARENT ADDRESS" }]}
        titleVariant="identifier"
        title={
          <>
            <span>{info.address}</span>
            <CopyButton value={info.address} label="address" />
          </>
        }
        meta={
          miningPool ? (
            <AddressNotes
              name={miningPool.name}
              mark={<MiningPoolMark miningPool={miningPool} />}
            />
          ) : label ? (
            <AddressNotes
              name={label.name}
              mark={<AddressLabelMark label={label} />}
              flag={label.flag}
            />
          ) : undefined
        }
        lede="Transparent addresses are fully public — balances and history below are visible to everyone, exactly like Bitcoin. For privacy, Zcash offers shielded addresses."
      />
      <StatGrid columns={3}>
        {/* A USD figure is allowed here because a transparent balance is public. BALANCE needs
            no qualifier: a current balance at a current price. RECEIVED and SENT do: they are
            lifetime sums, and without the qualifier "1,000 ZEC ≈ $473,000" would read as what
            the address received at the time, which these two numbers cannot support. */}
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
      <AddressHistory
        address={info.address}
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
