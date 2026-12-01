import type { ChartRange, CrossChainTokenSummary } from "@/domain";
import { CHART_RANGES, groupTokenRows, tokenKindTotals, utcDayFromSeconds } from "@/domain";
import { FilterChips } from "@/components/FilterChips";
import { PageHeader } from "@/components/PageHeader";
import { Panel } from "@/components/Panel";
import { StatCard } from "@/components/StatCard";
import { StatGrid } from "@/components/StatGrid";
import { formatCount, formatSharePct, formatZecWhole } from "@/lib/format";
import { CrossChainTabs } from "./CrossChainTabs";
import { TokenKindBars } from "./TokenKindBars";
import { TokenTable } from "./TokenTable";
import { tokensHref } from "./crossChainHref";
import { stableShare, stablecoinHeadline, sum } from "./token-copy";
import { windowPhrase } from "./window-copy";

export interface CrossChainTokensPageProps {
  summary: CrossChainTokenSummary;
  range: ChartRange;
}

/** A part of one direction's ZEC, or a dash where nothing crossed that way. */
function directionShare(part: number, total: number): string {
  return total > 0 ? formatSharePct((part / total) * 100, 0) : "—";
}

/** Tokens whose chains are open when the page loads: the two that show the idea at rest. */
const OPEN_AT_REST = ["USDT", "USDC"];

/**
 * Which tokens ZEC is swapped for and from: a headline on stablecoins, four tiles, the split by
 * kind per direction, and every token with its chains.
 *
 * The window is page-wide, as on the flows and protocols tabs. A token the protocol named only by
 * contract is one "unidentified" row, never a guessed ticker.
 */
export function CrossChainTokensPage({ summary, range }: CrossChainTokensPageProps) {
  const phrase = windowPhrase(range);
  const arriving = tokenKindTotals(summary.rows, "in");
  const leaving = tokenKindTotals(summary.rows, "out");
  const inTotal = sum(arriving);
  const outTotal = sum(leaving);
  const groups = groupTokenRows(summary.rows);
  const named = groups.filter((g) => g.ticker !== null).length;
  const chains = new Set(summary.rows.map((r) => r.chain)).size;
  const since = summary.windowStart ?? (summary.firstAt > 0 ? summary.firstAt : null);

  return (
    <>
      <PageHeader eyebrow={<>BRIDGES &amp; SWAPS</>} title="Cross-Chain" />

      <CrossChainTabs active="tokens" />

      <div className="mt-4">
        <FilterChips
          ariaLabel="Filter by time window"
          label="WINDOW"
          activeValue={range}
          options={CHART_RANGES.map((r) => ({
            value: r.value,
            label: r.label,
            href: tokensHref(r.value),
          }))}
        />

        <Panel className="mt-3">
          {inTotal + outTotal === 0 ? (
            <p className="text-xl font-bold text-ink-bright">
              No swaps recorded at these protocols {phrase === null ? "yet" : `in ${phrase}`}.
            </p>
          ) : (
            <p className="text-xl font-bold text-balance text-ink-bright" data-tokens-headline>
              {stablecoinHeadline(arriving, leaving, phrase)}
            </p>
          )}
          <p className="mt-1 text-xs text-ink-faint">
            {since === null ? "" : `Since ${utcDayFromSeconds(since)} · `}public swap protocols
            only, so the real total is higher
          </p>
        </Panel>

        {inTotal + outTotal === 0 ? null : (
          <>
            <StatGrid columns={4} className="mt-3">
              <StatCard
                label="ZEC IN FOR STABLECOINS"
                value={inTotal > 0 ? stableShare(arriving, 1, "≥ ") : "none"}
                sub={`${formatZecWhole(arriving.stable)} of ${formatZecWhole(inTotal)} arriving`}
              />
              <StatCard
                label="ZEC OUT TO STABLECOINS"
                value={outTotal > 0 ? stableShare(leaving, 1, "≥ ") : "none"}
                sub={`${formatZecWhole(leaving.stable)} of ${formatZecWhole(outTotal)} leaving`}
              />
              <StatCard
                label="TOKENS"
                value={formatCount(named)}
                sub={`on ${formatCount(chains)} ${chains === 1 ? "chain" : "chains"}`}
              />
              <StatCard
                label="UNIDENTIFIED"
                value={`${directionShare(arriving.unidentified, inTotal)} · ${directionShare(leaving.unidentified, outTotal)}`}
                sub="of ZEC in · out, named by contract only"
              />
            </StatGrid>

            <Panel className="mt-3">
              <h2 className="microlabel text-ink-bright">BY KIND</h2>
              <p className="mt-1 text-xs text-ink-dim">
                Arriving: what was paid for ZEC. Leaving: what ZEC became.
              </p>
              <TokenKindBars arriving={arriving} leaving={leaving} />
            </Panel>

            <Panel className="mt-3">
              <h2 className="microlabel text-ink-bright">TOKENS</h2>
              <p className="mt-1 mb-3 text-xs text-ink-dim">
                Each token across the chains it crossed from; a row opens to its chains.
              </p>
              <TokenTable groups={groups} openIds={OPEN_AT_REST} />
              <p className="mt-3 text-xs text-ink-faint">
                Unidentified: a token the protocol names only by its contract address. We never
                guess its ticker. Settlement legs (CACAO, RUNE) are not crossings and are left out.
              </p>
            </Panel>
          </>
        )}
      </div>
    </>
  );
}
