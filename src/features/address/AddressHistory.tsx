import Link from "@/components/Link";
import type { Transaction } from "@/domain";
import { addressDeltaZat } from "@/domain";
import { ChainLogo } from "@/components/ChainLogo";
import { DataTable } from "@/components/DataTable";
import { HashLink } from "@/components/HashLink";
import { CursorPagination } from "@/components/CursorPagination";
import { Panel } from "@/components/Panel";
import { DIRECTION_COLUMN, TxDirectionCell } from "@/components/TxDirectionCell";
import { KindPill } from "@/components/KindPill";
import { DataUnavailable } from "@/components/DataUnavailable";
import { Counterparty } from "./Counterparty";
import { COUNTERPARTY_CELL_CLASS, CounterpartyCell } from "./CounterpartyCell";
import { formatCount, formatUtc, formatZec, timeAgo } from "@/lib/format";

export interface AddressHistoryProps {
  /**
   * The address entries are matched on: the address itself, or for a post-quantum address its
   * lock's canonical form, which is how every entry paying it is written.
   */
  address: string;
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
}

// TYPE carries the shield and the word (what happened); DIRECTION carries the path the value
// took, which the word cannot say; FROM / TO, the other side of the transaction. On a phone the
// table is wider than the screen and scrolls, so FROM / TO moves under the hash in the first
// column (shown, never dropped, and always on screen), and BLOCK gives way, since SEEN still dates
// the row and the transaction page has the block.
const BLOCK_CELL_CLASS = "hidden sm:table-cell";
const COLUMNS = [
  { label: "TXID" },
  { label: "TYPE" },
  DIRECTION_COLUMN,
  { label: "FROM / TO", className: COUNTERPARTY_CELL_CLASS },
  { label: "NET" },
  { label: "BLOCK", className: BLOCK_CELL_CLASS },
  { label: "SEEN", align: "right" as const },
];

/** A ZEC figure carrying the asset's own mark, so the unit reads before the number does. */
export function ZecFigure({ zat }: { zat: number }) {
  return (
    <span className="inline-flex items-center gap-2">
      <ChainLogo chain="ZEC" emphasis="strong" />
      <span className="tabular-nums">{formatZec(zat)}</span>
    </span>
  );
}

/**
 * What this transaction did to this address's balance.
 *
 * Signed explicitly, because a bare number under a heading of NET would not say which way
 * it went. Red is reserved for negative deltas and an outgoing amount is exactly that, but the
 * sign carries the same message on its own, so it stays readable without the colour.
 */
function NetDelta({ tx, address }: { tx: Transaction; address: string }) {
  const delta = addressDeltaZat(tx, address);
  if (delta === 0) {
    // Reachable: a transaction can name this address on both sides and net to nothing.
    return <span className="text-ink-faint tabular-nums">0</span>;
  }
  const positive = delta > 0;
  return (
    <span className={`whitespace-nowrap tabular-nums ${positive ? "text-green" : "text-red"}`}>
      {positive ? "+" : "−"}
      {formatZec(Math.abs(delta))}
    </span>
  );
}

/** A public address's history: what each transaction was and what it did to the address. */
export function AddressHistory({
  address,
  txs,
  now,
  newerHref,
  olderHref,
  newestHref,
  oldestHref,
}: AddressHistoryProps) {
  return (
    <>
      {/*
        The columns answer what an address page is for: what kind of transaction it was, which
        way value moved, who was on the other side, what it did to this address, and when.
      */}
      <Panel title="TRANSACTIONS" className="mt-3">
        {txs === null || now === null ? (
          <DataUnavailable what="This address's history" inset />
        ) : (
          <DataTable caption={`Transactions for ${address}, newest first`} columns={COLUMNS}>
            {txs.map((tx) => (
              <tr key={tx.txid} className="row-hover hairline-b last:border-0">
                {/* The four list tables share one row shape: a one-line hash on a phone and from
                  `xl` (between, it may break after its ellipsis — see TxsListPage), and a time
                  that never splits into "8s / ago". */}
                <td className="whitespace-nowrap sm:max-xl:whitespace-normal">
                  <HashLink value={tx.txid} href={`/tx/${tx.txid}`} edge={8} copyable />
                  {/* On a phone the table scrolls sideways and only its first column is sure to
                    be on screen, so the other side sits here, under the hash. */}
                  <span className="mt-1 block whitespace-normal sm:hidden">
                    <Counterparty tx={tx} address={address} />
                  </span>
                </td>
                <td>
                  <KindPill tx={tx} />
                </td>
                <TxDirectionCell tx={tx} />
                <CounterpartyCell tx={tx} address={address} />
                <td className="text-xs">
                  <NetDelta tx={tx} address={address} />
                </td>
                <td className={BLOCK_CELL_CLASS}>
                  {tx.blockHeight !== null ? (
                    <Link
                      href={`/block/${tx.blockHeight}`}
                      className="text-green tabular-nums hover:underline"
                    >
                      #{formatCount(tx.blockHeight)}
                    </Link>
                  ) : (
                    <span className="microlabel text-ink-dim">PENDING</span>
                  )}
                </td>
                <td
                  className="text-right text-xs whitespace-nowrap text-ink-faint tabular-nums"
                  title={formatUtc(tx.timestamp)}
                >
                  {timeAgo(tx.timestamp, now)}
                </td>
              </tr>
            ))}
          </DataTable>
        )}
      </Panel>
      <CursorPagination
        newerHref={newerHref}
        olderHref={olderHref}
        newestHref={newestHref}
        oldestHref={oldestHref}
      />
    </>
  );
}
