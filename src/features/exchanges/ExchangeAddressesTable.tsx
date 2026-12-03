import {
  EXCHANGES,
  EXCHANGE_NAMES,
  addressLabel,
  type ExchangeAddressHolding,
  type ExchangeAddressHoldings,
  type ExchangeId,
} from "@/domain";
import { EcosystemLogo } from "@/components/EcosystemLogo";
import { FlushEnd } from "@/components/FlushEnd";
import { HashLink } from "@/components/HashLink";
import { Panel } from "@/components/Panel";
import { Unmeasured } from "@/components/Unmeasured";
import { formatCount, formatZecWhole } from "@/lib/format";
import { phoneZec } from "./flow-copy";

export interface ExchangeAddressesTableProps {
  /** Null when the balances could not be read. */
  holdings: ExchangeAddressHoldings | null;
  /** One exchange, or null for all of them. */
  exchange: ExchangeId | null;
}

/** Whole coins from `sm`, compact on a phone; the exact amount in the title. */
function Figure({ zat, signed = false }: { zat: number; signed?: boolean }) {
  const sign = signed && zat !== 0 ? (zat > 0 ? "+" : "−") : "";
  const abs = Math.abs(zat);
  return (
    <span title={`${formatCount(zat)} zatoshi`}>
      <span className="sm:hidden">{`${sign}${phoneZec(abs)}`}</span>
      <span className="hidden sm:inline">{`${sign}${formatZecWhole(abs)}`}</span>
    </span>
  );
}

/** The wallet's kind from its label, without the exchange's name every row of the group shares. */
export function walletKind(address: string, exchange: ExchangeId): string | null {
  const name = addressLabel(address)?.name ?? null;
  if (name === null) return null;
  if (name === EXCHANGE_NAMES[exchange]) return null;
  const prefix = `${EXCHANGE_NAMES[exchange]} `;
  return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

/** Largest first; an address whose balance is unknown goes last, never ranked as zero. */
function byHolding(a: ExchangeAddressHolding, b: ExchangeAddressHolding): number {
  if (a.zat === null || b.zat === null) return a.zat === null ? (b.zat === null ? 0 : 1) : -1;
  return b.zat - a.zat || a.address.localeCompare(b.address);
}

const TH = "border-b border-edge-faint pb-2 font-normal whitespace-nowrap";

/**
 * Every labelled address behind the exchange figures, grouped by exchange: what it holds at the
 * newest block and its change over the last 30 days. A group's total is stated only when every
 * address in it is known.
 */
export function ExchangeAddressesTable({ holdings, exchange }: ExchangeAddressesTableProps) {
  if (holdings === null) {
    return (
      <Panel title="ADDRESSES">
        <p className="text-sm text-ink-faint">
          The addresses&apos; balances are <Unmeasured /> just now.
        </p>
      </Panel>
    );
  }
  const shown = exchange === null ? EXCHANGES : [exchange];
  const groups = shown
    .map((e) => {
      const rows = holdings.rows.filter((r) => r.exchange === e).sort(byHolding);
      const total = rows.every((r) => r.zat !== null)
        ? rows.reduce((s, r) => s + (r.zat ?? 0), 0)
        : null;
      return { e, rows, total };
    })
    .filter((g) => g.rows.length > 0)
    .sort((a, b) => (b.total ?? -1) - (a.total ?? -1));
  const count = groups.reduce((n, g) => n + g.rows.length, 0);

  return (
    <Panel title="ADDRESSES">
      <p className="mb-3 text-xs text-ink-faint">
        {`${formatCount(count)} labelled ${count === 1 ? "address" : "addresses"}, held at the newest block; change since ${holdings.fromDay}.`}
      </p>
      <div>
        <table className="data-table w-full min-w-[17rem] text-sm max-sm:text-xs">
          <caption className="sr-only">
            Each labelled exchange address, what it holds and its change over 30 days
          </caption>
          <thead>
            <tr className="microlabel text-left">
              <th className={`${TH} max-sm:pe-0`}>ADDRESS</th>
              <th className={`${TH} hidden md:table-cell`}>WALLET</th>
              <th className={`${TH} text-right`}>
                <FlushEnd>HELD</FlushEnd>
              </th>
              <th className={`${TH} text-right max-sm:pe-1`}>
                <FlushEnd>30 DAYS</FlushEnd>
              </th>
            </tr>
          </thead>
          {groups.map(({ e, rows, total }) => (
            <tbody key={e} data-exchange={e}>
              <tr className="hairline-b">
                <th scope="rowgroup" className="pt-3 text-left font-normal text-ink max-sm:pe-0">
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <EcosystemLogo logo={e} />
                    {EXCHANGE_NAMES[e]}
                    <span className="text-xs text-ink-faint">{`· ${formatCount(rows.length)}`}</span>
                  </span>
                </th>
                <td className="hidden pt-3 md:table-cell" />
                {/* An unknown total spans both figure columns, so the word fits a 360 px screen. */}
                {total === null ? (
                  <td colSpan={2} className="pt-3 text-right max-sm:pe-1">
                    <Unmeasured />
                  </td>
                ) : (
                  <>
                    <td className="pt-3 text-right font-mono whitespace-nowrap text-ink-bright">
                      <Figure zat={total} />
                    </td>
                    <td className="pt-3 max-sm:pe-1" />
                  </>
                )}
              </tr>
              {rows.map((r) => (
                <tr key={r.address} className="hairline-b last:border-0">
                  <td className="text-ink-dim max-sm:pe-0">
                    <HashLink
                      value={r.address}
                      href={`/address/${r.address}`}
                      edge={5}
                      copyable
                      copyLabel="address"
                    />
                  </td>
                  <td className="hidden text-ink-dim md:table-cell">{walletKind(r.address, e)}</td>
                  {r.zat === null ? (
                    // Its change is unknown too: one word across both columns.
                    <td colSpan={2} className="text-right max-sm:pe-1">
                      <Unmeasured />
                    </td>
                  ) : (
                    <>
                      <td className="text-right font-mono whitespace-nowrap text-ink-dim">
                        <Figure zat={r.zat} />
                      </td>
                      <td
                        className={[
                          "text-right font-mono whitespace-nowrap max-sm:pe-1",
                          r.changeZat !== null && r.changeZat < 0 ? "text-red" : "text-ink-faint",
                        ].join(" ")}
                      >
                        {r.changeZat === null ? (
                          <Unmeasured />
                        ) : (
                          <Figure zat={r.changeZat} signed />
                        )}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </Panel>
  );
}
