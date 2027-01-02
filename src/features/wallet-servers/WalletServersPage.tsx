import { DataUnavailable } from "@/components/DataUnavailable";
import { PageHeader } from "@/components/PageHeader";
import { Panel } from "@/components/Panel";
import type { WalletServerReport } from "@/domain";
import { CheckItYourself } from "./CheckItYourself";
import { CheckNotes } from "./CheckNotes";
import { ROW_GRID, WalletServerRow } from "./WalletServerRow";
import { WalletServersHero } from "./WalletServersHero";

export interface WalletServersPageProps {
  /** Null when the results could not be read: never shown as "no server". */
  report: WalletServerReport | null;
}

/**
 * `/wallet-servers`: what each public light wallet server sent us in the last hourly check, held
 * against our own node. In the order of the alphabet, because it is not a ranking.
 */
export function WalletServersPage({ report }: WalletServersPageProps) {
  return (
    <>
      <PageHeader
        eyebrow="NETWORK"
        title="Wallet servers"
        lede="Most Zcash wallets get their blocks from a server like these. If it leaves a transaction out, a payment may never show up. So every hour we ask each one for the same blocks and compare them with our own node."
      />
      {report === null ? <DataUnavailable what="The wallet server checks" /> : null}
      {report !== null && report.run === null ? (
        <Panel>
          <p className="text-sm text-ink-dim">No check has finished yet.</p>
        </Panel>
      ) : null}
      {report !== null && report.run !== null ? (
        <>
          <WalletServersHero report={report} run={report.run} />
          <Panel
            className="mt-4"
            title="Every server"
            action={
              <span className="text-right text-xs text-ink-faint">A to Z, not a ranking</span>
            }
          >
            <div aria-hidden className={`microlabel hidden pb-2 lg:grid ${ROW_GRID}`}>
              <span>Server</span>
              <span className="flex justify-between">
                <span>24 h ago</span>
                <span>now</span>
              </span>
              <span>Result</span>
              <span className="text-right">Behind</span>
              <span className="text-right">Answer</span>
            </div>
            <ul>
              {report.servers.map((server) => (
                <WalletServerRow
                  key={server.host}
                  server={server}
                  dayChecks={report.dayChecks}
                  asOf={report.asOf}
                />
              ))}
            </ul>
            <p className="mt-2 text-xs text-ink-faint">
              One bar per check, over the last 24 hours. &ldquo;Behind&rdquo; is in blocks. The time
              is to a first answer, from our server: yours will differ.
            </p>
          </Panel>
          <CheckNotes />
          <CheckItYourself run={report.run} host={report.servers[0]?.host ?? "<host:port>"} />
        </>
      ) : null}
    </>
  );
}
