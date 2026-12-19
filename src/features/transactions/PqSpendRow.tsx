import type { ReactNode } from "react";
import type { PqInputSpend } from "@/domain";
import { BONSAI_SIGNING_BUDGET, everyKeySigns, signingBudgetUsedPct } from "@/domain";
import { CopyButton } from "@/components/CopyButton";
import { AddressLink } from "@/components/AddressLink";
import { formatCount, formatSharePct, shortHash } from "@/lib/format";

export interface PqSpendRowProps {
  spend: PqInputSpend;
  /** The address the spent coin was locked to: the input's `tu` address, `""` when unknown. */
  address: string;
  /** Whether the transaction is in a block: an unconfirmed spend states no signing budget. */
  confirmed: boolean;
}

/** "1 key", "2 of 3 keys": who had to sign. */
function policyText(required: number, keys: number): string {
  return keys === 1 ? "1 key" : `${required} of ${keys} keys`;
}

/**
 * How much of a key's signing budget its spends show, or null to show nothing. A floor only when
 * every key signs every spend (one key, or n of n); under k of n a key may sit a spend out, so no
 * count is claimed. Nothing for an unconfirmed spend or a count that is not a positive figure.
 */
function budgetLine(spend: PqInputSpend, confirmed: boolean): ReactNode {
  const { policy, addressSpends } = spend;
  if (policy === null) {
    return "Its script is not a standard form, so its keys are not listed.";
  }
  if (!everyKeySigns(policy)) {
    return "Each key has its own signing budget. A key that did not sign here used none of it.";
  }
  if (!confirmed || addressSpends === null || addressSpends === 0) return null;
  const whom = policy.keys.length === 1 ? "This key has" : "Each key has";
  return (
    <>
      {whom} signed at least <span className="tabular-nums">{formatCount(addressSpends)}</span>{" "}
      {addressSpends === 1 ? "time" : "times"} on chain:{" "}
      <span className="tabular-nums">{formatSharePct(signingBudgetUsedPct(addressSpends), 2)}</span>{" "}
      of a regular key&apos;s{" "}
      <span className="tabular-nums">{formatCount(BONSAI_SIGNING_BUDGET.regular)}</span> signatures.
    </>
  );
}

/** One post-quantum input: the address it spent from, who had to sign, and who did. */
export function PqSpendRow({ spend, address, confirmed }: PqSpendRowProps) {
  const { policy, signed, signatures } = spend;
  const budget = budgetLine(spend, confirmed);
  return (
    <li className="border-t border-edge-faint pt-3 first:border-t-0 first:pt-0">
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-ink">
        <span className="text-ink-dim">from</span>
        {address === "" ? (
          <span className="text-ink-faint">an address that could not be read</span>
        ) : (
          <AddressLink address={address} edge={8} copyable />
        )}
        {policy !== null ? (
          <span className="whitespace-nowrap text-ink-dim">
            · {policyText(policy.required, policy.keys.length)}
          </span>
        ) : null}
        {signatures !== null ? (
          <span className="whitespace-nowrap text-ink-dim">
            · {formatCount(signatures)} {signatures === 1 ? "signature" : "signatures"}
          </span>
        ) : null}
      </p>
      {policy !== null && signed !== null ? (
        <ul className="mt-2 space-y-1" aria-label="keys">
          {policy.keys.map((key, i) => (
            <li key={key} className="flex flex-wrap items-center gap-x-2 text-xs">
              <span className="inline-flex items-center font-mono text-ink-dim" title={key}>
                key {shortHash(key, 6)}
                <CopyButton value={key} label="public key" />
              </span>
              {signed[i] ? (
                <span className="text-green">signed</span>
              ) : (
                <span className="text-ink-faint">did not sign</span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {budget === null ? null : (
        <p className="mt-2 text-xs leading-relaxed text-ink-dim">{budget}</p>
      )}
    </li>
  );
}
