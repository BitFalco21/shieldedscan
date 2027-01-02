import { Fragment } from "react";

import { Badge } from "@/components/Badge";
import Link from "@/components/Link";
import type { WalletServerStatus } from "@/domain";
import { formatCount } from "@/lib/format";
import { CheckStrip } from "./CheckStrip";
import { STATE_BADGE, behindText, faultLines, stateNote, weekText } from "./wallet-server-text";

export interface WalletServerRowProps {
  server: WalletServerStatus;
  /** The report's own: when the checks of the last day began, and when it was read. */
  dayChecks: readonly number[];
  asOf: number;
}

/** Shared with the heading row, so that the two cannot drift apart. */
export const ROW_GRID =
  "lg:grid-cols-[minmax(0,1.4fr)_minmax(0,2fr)_8.5rem_5.5rem_5rem] lg:gap-x-5";

const software = ({ software: name, version }: WalletServerStatus) =>
  name === null ? "software not read" : [name, version].filter(Boolean).join(" ");

/** One server: its name, its last day, what the newest check found, and why when that is not "complete". */
export function WalletServerRow({ server, dayChecks, asOf }: WalletServerRowProps) {
  const badge = STATE_BADGE[server.state];
  const note = stateNote(server);
  // A name too long for its column breaks between its parts, never inside the port.
  const nameParts = server.host.split(/(?=[.:])/);
  return (
    <li
      data-server={server.host}
      data-state={server.state}
      className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 border-t border-edge-faint py-3.5 lg:items-start ${ROW_GRID}`}
    >
      <div className="min-w-0">
        <h3 className="font-bold break-words text-ink-bright">
          {nameParts.map((part, i) => (
            <Fragment key={i}>
              {i > 0 && <wbr />}
              {part}
            </Fragment>
          ))}
        </h3>
        <p className="text-xs break-words text-ink-faint">{software(server)}</p>
      </div>
      <div className="col-span-2 row-start-2 min-w-0 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:pt-1">
        <CheckStrip host={server.host} day={server.day} checks={dayChecks} asOf={asOf} />
        {note === null ? null : <p className="mt-2 text-xs text-ink-dim">{note}</p>}
        {faultLines(server).map(({ text, height }) => (
          <p key={text} className="mt-2 text-xs text-warn">
            {text}
            {height === null ? null : (
              <>
                {" (block "}
                <Link href={`/block/${height}`} className="underline underline-offset-2">
                  {formatCount(height)}
                </Link>
                )
              </>
            )}
            .
          </p>
        ))}
        <p className="mt-2 text-xs text-ink-faint">{weekText(server.week)}</p>
      </div>
      <div className="text-right lg:col-start-3 lg:text-left">
        <Badge tone={badge.tone} dashed={server.state === "checking"}>
          {badge.label}
        </Badge>
      </div>
      <div className="col-span-2 flex flex-wrap justify-between gap-x-4 lg:contents">
        <Figure label="Behind" value={behindText(server.blocksBehind)} />
        <Figure
          label="First answer"
          value={server.firstByteMs === null ? "—" : `${formatCount(server.firstByteMs)} ms`}
        />
      </div>
    </li>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <p className="text-xs whitespace-nowrap text-ink-dim tabular-nums lg:text-right lg:text-sm">
      <span className="text-ink-faint lg:sr-only">{label} </span>
      {value}
    </p>
  );
}
