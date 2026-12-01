import type { NodeSoftwareProfile } from "@/domain";
import { CountryFlag } from "@/components/CountryFlag";
import { HostingMark } from "@/components/HostingMark";
import { Panel } from "@/components/Panel";
import { formatCount } from "@/lib/format";
import { netPct, shortAsnOrg } from "../net-format";
import { NetBar } from "../NetBar";
import { clientToneClass } from "../net-palette";

export interface ClientHostingProps {
  profile: NodeSoftwareProfile;
}

const COUNTRIES_SHOWN = 10;

/**
 * Which networks host this client's nodes, each as a share of them, and GeoIP's country for each
 * as one line of flags. A network with fewer than `minNodes` of them is folded, never named; a
 * country is where GeoIP places a server, not where its operator lives.
 */
export function ClientHosting({ profile }: ClientHostingProps) {
  const { hosting, nodes } = profile;
  const max = Math.max(1, ...hosting.networks.map((n) => n.nodes), hosting.other);
  const countries = profile.countries.filter((c) => c.country !== null);
  const shown = countries.slice(0, COUNTRIES_SHOWN);
  const rest = countries.slice(COUNTRIES_SHOWN).reduce((s, c) => s + c.count, 0);
  const unplaced = profile.countries.find((c) => c.country === null)?.count ?? 0;
  return (
    <Panel title="hosting" fill>
      <p className="mb-3 text-xs text-ink-dim">
        The network announcing each {profile.client} node&apos;s address, as a share of its{" "}
        {formatCount(nodes)} nodes.
      </p>
      <ol className="net-rows">
        {hosting.networks.map((n) => (
          <li key={n.asn} className="net-row net-row-wide">
            <span className="net-row-name" title={n.org}>
              <HostingMark org={n.org} />
              <span className="truncate">{shortAsnOrg(n.org)}</span>
            </span>
            <NetBar share={n.nodes / max} toneClass={clientToneClass(profile.client)} />
            <span className="net-row-count">
              {n.nodes}
              <small> · {netPct(n.nodes, nodes)}</small>
            </span>
          </li>
        ))}
        {hosting.other > 0 ? (
          <li className="net-row net-row-wide">
            <span className="net-row-name text-ink-faint">
              {hosting.otherNetworks} smaller {hosting.otherNetworks === 1 ? "network" : "networks"}
            </span>
            <NetBar share={hosting.other / max} toneClass="text-ink-faint" />
            <span className="net-row-count">
              {hosting.other}
              <small> · {netPct(hosting.other, nodes)}</small>
            </span>
          </li>
        ) : null}
      </ol>
      {hosting.unknown > 0 ? (
        <p className="mt-2 text-xs text-ink-faint">
          {formatCount(hosting.unknown)} with no network found.
        </p>
      ) : null}
      {shown.length > 0 ? (
        <div className="mt-4">
          <div className="microlabel mb-2">server locations</div>
          <ul className="flex flex-wrap gap-x-3.5 gap-y-1.5 text-xs text-ink-dim">
            {shown.map((c) => (
              <li
                key={c.country}
                className="inline-flex items-center gap-1.5"
                title={c.country ?? ""}
              >
                <CountryFlag country={c.country} />
                <span>{c.country}</span>
                <span className="text-ink tabular-nums">{c.count}</span>
              </li>
            ))}
            {rest > 0 ? (
              <li className="text-ink-faint">
                {countries.length - shown.length} more · {rest}
              </li>
            ) : null}
            {unplaced > 0 ? <li className="text-ink-faint">unplaced · {unplaced}</li> : null}
          </ul>
          <p className="mt-2 text-xs text-ink-faint">
            GeoIP of a server, not where its operator lives.
          </p>
        </div>
      ) : null}
    </Panel>
  );
}
