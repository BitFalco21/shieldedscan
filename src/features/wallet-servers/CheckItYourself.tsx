import type { ReactNode } from "react";

import { CopyButton } from "@/components/CopyButton";
import { Panel } from "@/components/Panel";
import type { WalletServerRun } from "@/domain";
import { formatCount } from "@/lib/format";
import { GITHUB_REPO_URL } from "@/lib/links";

export interface CheckItYourselfProps {
  run: WalletServerRun;
  /** The server of the example: the first of the list, which singles out nobody. */
  host: string;
}

/** The newest hundred blocks of the run: enough to see the same result, in a few seconds. */
const BLOCKS = 100;
const ISSUES_URL = `${GITHUB_REPO_URL}/issues`;
const LINK = "text-green hover:underline";

/** The same check with the reader's own node in the place of ours, and where to say that we are wrong. */
export function CheckItYourself({ run, host }: CheckItYourselfProps) {
  const from = Math.max(run.fromHeight, run.toHeight - BLOCKS + 1);
  const command = `npm run check:wallet-server -- ${host.includes(":") ? host : `${host}:443`} http://127.0.0.1:8232 ${from} ${run.toHeight}`;
  return (
    <Panel
      className="mt-4"
      title="Check it yourself"
      action={<span className="text-right text-xs text-ink-faint">without trusting us</span>}
    >
      <ol className="list-inside list-decimal space-y-4 text-sm text-ink-dim marker:text-green-dim">
        <li>
          Get{" "}
          <a className={LINK} href={GITHUB_REPO_URL} rel="noreferrer" target="_blank">
            our code
          </a>{" "}
          and install it.
          <Code value={`git clone ${GITHUB_REPO_URL} && cd shieldedscan && npm ci`} />
        </li>
        <li>
          Run the same check on any server, against a Zcash node of your own.
          <Code value={command} />
        </li>
        <li>
          {`Its first line is your node's hash of block ${formatCount(run.toHeight)}. Ours is:`}
          <Code value={run.toHash} />
        </li>
      </ol>
      <p className="mt-4 border-t border-edge-faint pt-3 text-sm text-ink-dim">
        Is a result wrong, or a public server missing?{" "}
        <a className={LINK} href={ISSUES_URL} rel="noreferrer" target="_blank">
          Tell us on GitHub
        </a>
        .
      </p>
    </Panel>
  );
}

function Code({ value }: { value: string }): ReactNode {
  return (
    <span className="mt-1.5 flex items-start gap-2 border border-edge-faint px-3 py-2">
      <code className="min-w-0 flex-1 text-xs break-words text-ink">{value}</code>
      <CopyButton value={value} label="command" />
    </span>
  );
}
