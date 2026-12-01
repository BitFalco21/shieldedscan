import type { CrossChainTokenGroup, CrossChainTokenRow, CrossChainVolumeSide } from "@/domain";
import { ZATS_PER_ZEC, addSides } from "@/domain";
import { Badge } from "@/components/Badge";
import { ChainLogo } from "@/components/ChainLogo";
import { DataTable, type TableColumn } from "@/components/DataTable";
import { chainName } from "@/lib/chains";
import { formatCount, formatSharePct, formatZec, formatZecVolumeCompact } from "@/lib/format";
import { formatUsdAtSwap } from "./usd-at-swap";

export interface TokenTableProps {
  groups: CrossChainTokenGroup[];
  /** Groups whose chains are listed when the page loads. */
  openIds: readonly string[];
}

/** How many chain names a row shows before folding the rest into a count. */
const CHAINS_SHOWN = 4;

/**
 * A ZEC volume in a column whose header names the unit: compact from 10K, whole coins from 100
 * (the cents of a hundred-ZEC sum say nothing here, and cost a phone its second column), two
 * decimals below. The exact amount rides in the cell's `title`.
 */
function columnZec(zat: number): string {
  return zat >= 100 * ZATS_PER_ZEC && zat < 10_000 * ZATS_PER_ZEC
    ? formatCount(Math.round(zat / ZATS_PER_ZEC))
    : formatZecVolumeCompact(zat);
}

const COLUMNS: TableColumn[] = [
  { label: "TOKEN" },
  { label: "CHAINS", className: "hidden md:table-cell" },
  { label: "ZEC IN", align: "right" },
  { label: "ZEC OUT", align: "right" },
  { label: "IN / OUT", className: "hidden lg:table-cell" },
  // Below `sm` the two ZEC columns are what fits beside the token; swaps and dollars drop.
  { label: "SWAPS", align: "right", className: "hidden sm:table-cell" },
  { label: "USD AT SWAP", align: "right", className: "hidden sm:table-cell" },
];

/**
 * Every token, largest first, each opening to the chains it crossed from.
 *
 * Each token is its own `<tbody>`, and its chain rows show while that body's checkbox is ticked
 * (`group-has-[input:checked]`), so the rows open and close with JavaScript off, as the filter
 * menus do. The checkbox is the toggle, drawn as a chevron, and keeps its native focus ring.
 */
export function TokenTable({ groups, openIds }: TokenTableProps) {
  return (
    <DataTable caption="ZEC swapped per token" columns={COLUMNS} rowGroups>
      {groups.map((g) => (
        <TokenBody key={g.id} group={g} open={openIds.includes(g.id)} />
      ))}
    </DataTable>
  );
}

function TokenBody({ group, open }: { group: CrossChainTokenGroup; open: boolean }) {
  const multi = group.chains.length > 1;
  const name = group.ticker ?? "unidentified token";
  return (
    <tbody className="group" data-token={group.id}>
      <tr
        className="hairline-b"
        data-filter-row={`${group.id}:${group.in.zecAmountZat + group.out.zecAmountZat}`}
      >
        <th scope="row" className="text-left font-normal">
          {/* On a phone the name may wrap ("unidentified / token") and a badge drops below it;
              the toggle and the mark never part from the name. */}
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="flex items-center gap-1.5 sm:gap-2">
              {multi ? (
                <span className="relative inline-flex h-4 w-4 shrink-0">
                  <input
                    type="checkbox"
                    defaultChecked={open}
                    aria-label={`${name}: show its ${group.chains.length} chains`}
                    className="peer absolute inset-0 m-0 h-4 w-4 cursor-pointer appearance-none rounded-sm"
                  />
                  <svg
                    viewBox="0 0 16 16"
                    aria-hidden
                    className="pointer-events-none h-4 w-4 text-ink-faint transition-transform peer-checked:rotate-90 peer-checked:text-ink"
                    fill="currentColor"
                  >
                    <path d="M6 4l5 4-5 4z" />
                  </svg>
                </span>
              ) : (
                <span className="h-4 w-4 shrink-0" aria-hidden />
              )}
              <TokenMark group={group} />
              <span className="min-w-0 text-ink-bright">{name}</span>
            </span>
            {group.synthetic ? <Badge tone="faint">wrapped</Badge> : null}
            {group.kind === "stable" ? (
              <span className="hidden sm:inline">
                <Badge tone="faint">stable</Badge>
              </span>
            ) : null}
          </span>
          {multi ? null : (
            <span className="mt-0.5 block pl-6 text-xs text-ink-dim md:hidden">
              on {chainName((group.chains[0] as CrossChainTokenRow).chain)}
            </span>
          )}
        </th>
        <td className="hidden md:table-cell">
          <ChainNames chains={group.chains} />
        </td>
        <Figures side={group} />
      </tr>
      {multi
        ? group.chains.map((row) => (
            <tr
              key={`${row.chain}:${row.asset}`}
              className="hidden text-ink-dim group-has-[input:checked]:table-row"
              data-token-chain={row.chain}
            >
              <th scope="row" className="pl-6 text-left text-xs font-normal">
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <ChainLogo chain={row.chain} size="sm" />
                  on {chainName(row.chain)}
                </span>
              </th>
              <td className="hidden md:table-cell" />
              <Figures side={row} small />
            </tr>
          ))
        : null}
    </tbody>
  );
}

/** The figure columns, for a token or one of its chains. */
function Figures({
  side,
  small = false,
}: {
  side: { in: CrossChainVolumeSide; out: CrossChainVolumeSide };
  small?: boolean;
}) {
  const both = addSides(side.in, side.out);
  const text = small ? "text-xs" : "";
  return (
    <>
      <td
        className={`text-right whitespace-nowrap tabular-nums ${text}`}
        title={formatZec(side.in.zecAmountZat)}
      >
        {columnZec(side.in.zecAmountZat)}
      </td>
      <td
        className={`text-right whitespace-nowrap tabular-nums ${text}`}
        title={formatZec(side.out.zecAmountZat)}
      >
        {columnZec(side.out.zecAmountZat)}
      </td>
      <td className="hidden lg:table-cell">
        <InOutBar inZat={side.in.zecAmountZat} outZat={side.out.zecAmountZat} />
      </td>
      <td className={`hidden text-right whitespace-nowrap tabular-nums sm:table-cell ${text}`}>
        {formatCount(both.transfers)}
      </td>
      <td
        className={`hidden text-right whitespace-nowrap text-ink-dim tabular-nums sm:table-cell ${text}`}
      >
        {formatUsdAtSwap(both)}
      </td>
    </>
  );
}

/** The token's mark: its own when a reviewed mark exists, a lettermark otherwise. */
function TokenMark({ group }: { group: CrossChainTokenGroup }) {
  if (group.ticker === null) {
    // No ticker, so no mark to borrow: a chain's mark would claim the chain's own coin.
    return (
      <span
        aria-hidden
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-dashed border-ink-faint text-[11px] text-ink-faint"
      >
        ?
      </span>
    );
  }
  return <ChainLogo chain={group.ticker} />;
}

/** The chains a token crossed from, largest first, the rest counted. */
function ChainNames({ chains }: { chains: readonly CrossChainTokenRow[] }) {
  const shown = chains.slice(0, CHAINS_SHOWN);
  const rest = chains.length - shown.length;
  return (
    <span className="flex flex-wrap gap-1">
      {shown.map((c) => (
        <Badge key={`${c.chain}:${c.asset}`} tone="neutral">
          {chainName(c.chain)}
        </Badge>
      ))}
      {rest > 0 ? <Badge tone="faint">+{rest}</Badge> : null}
    </span>
  );
}

/** The share arriving against leaving, drawn; the two figures sit in their own columns. */
function InOutBar({ inZat, outZat }: { inZat: number; outZat: number }) {
  const total = inZat + outZat;
  const inPct = total > 0 ? (inZat / total) * 100 : 0;
  return (
    <svg viewBox="0 0 100 6" preserveAspectRatio="none" className="h-1.5 w-24" aria-hidden>
      <title>
        {total > 0 ? `in ${formatSharePct(inPct, 0)} · out ${formatSharePct(100 - inPct, 0)}` : ""}
      </title>
      <rect width="100" height="6" rx="1" className="text-edge-faint" fill="currentColor" />
      <rect width={inPct} height="6" className="text-green-dim" fill="currentColor" />
      <rect
        x={inPct}
        width={total > 0 ? 100 - inPct : 0}
        height="6"
        className="text-ink-faint"
        fill="currentColor"
      />
    </svg>
  );
}
