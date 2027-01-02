import type { ReactNode } from "react";
import type { AddressFlag } from "@/domain";

export interface AddressNotesProps {
  name: string;
  mark: ReactNode;
  flag?: AddressFlag;
}

/**
 * The name tag, and the theft flag when there is one: an address page's header, and its card.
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
export function AddressNotes({ name, mark, flag }: AddressNotesProps) {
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
