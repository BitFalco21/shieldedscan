"use client";

import { useState } from "react";
import { UsdBasisChip } from "@/components/UsdBasisChip";
import { useHydrated } from "@/lib/use-hydrated";
import { NOW_BASIS, usdFlipChanges, usdShown } from "@/lib/usd-then-now";

export interface UsdThenNowProps {
  /** The figure the page has always shown, pre-formatted. */
  then: string;
  /** The same ZEC amount at today's price, formatted the same way; null when there is no price. */
  now: string | null;
  /** What `then` is priced at, e.g. "ZEC price on 3 Mar 2025". */
  thenBasis: string;
  /** Which figure this is, for the chip's spoken name: "fee", "public value", "amount". */
  subject: string;
  /** The chip's word for `then`. */
  thenWord?: "then" | "at swap";
  /** Classes of the span holding the figure, exactly as the caller rendered it before. */
  className?: string;
  /** Title on the figure while it shows `then`; a title describing `then` would be false on `now`. */
  thenTitle?: string;
  /**
   * Text around the figure, e.g. the parentheses in prose. It joins the figure's unbreakable
   * group, so any break point (the space before "(") belongs outside, with the caller.
   */
  around?: readonly [string, string];
}

/**
 * A dollar figure beside a public ZEC amount, with a chip that flips it between its original
 * basis and today's value.
 *
 * A reader without JavaScript gets exactly the figure the page always printed and no control: the
 * chip appears only after hydration, and only when flipping would change what is shown. The
 * choice is React state, so it is stored nowhere and resets on every load.
 *
 * Until hydration the server marks a figure that will gain a chip with `data-usd-chip`, and a
 * rule that applies only when scripting is enabled holds the chip's room (`components.css`).
 * The chip then lands where the line already broke, instead of re-flowing a sentence.
 */
export function UsdThenNow({
  then,
  now,
  thenBasis,
  subject,
  thenWord = "then",
  className,
  thenTitle,
  around,
}: UsdThenNowProps) {
  const hydrated = useHydrated();
  const [showNow, setShowNow] = useState(false);
  const changes = usdFlipChanges(then, now);
  const chip = hydrated && changes;
  const flipped = chip && showNow;
  const figure = usdShown(then, now, flipped) ?? then;
  return (
    <span
      // Unbreakable once the chip is in: the figure, `around` and the chip. Whatever precedes
      // this span, the ZEC amount included, wraps as before.
      className={chip ? [className, "whitespace-nowrap"].filter(Boolean).join(" ") : className}
      title={flipped ? NOW_BASIS : thenTitle}
      data-usd-chip={!hydrated && changes ? thenWord : undefined}
    >
      {around === undefined ? (
        figure
      ) : (
        <>
          {around[0]}
          <span>{figure}</span>
          {around[1]}
        </>
      )}
      {chip ? (
        <UsdBasisChip
          now={showNow}
          onToggle={() => setShowNow((v) => !v)}
          subject={subject}
          thenWord={thenWord}
          thenBasis={thenBasis}
          nowBasis={NOW_BASIS}
          className="ml-1.5"
        />
      ) : null}
    </span>
  );
}
