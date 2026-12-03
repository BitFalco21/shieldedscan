"use client";

import { useState } from "react";
import { UsdBasisChip } from "@/components/UsdBasisChip";
import { useHydrated } from "@/lib/use-hydrated";
import { NOW_BASIS, usdFlipChanges } from "@/lib/usd-then-now";

export interface UsdThenNowProps {
  /** The figure the page has always shown, pre-formatted. */
  then: string;
  /** The same ZEC amount at today's price, formatted the same way; null when there is no price. */
  now: string | null;
  /** What `then` is priced at, e.g. "ZEC price on 3 Mar 2025". */
  thenBasis: string;
  /** The chip's word for `then`. */
  thenWord?: "then" | "at swap";
  /** Classes of the span holding the figure, exactly as the caller rendered it before. */
  className?: string;
  /** Title on the figure while it shows `then`; a title describing `then` would be false on `now`. */
  thenTitle?: string;
  /** Text around the figure inside the same unbreakable group, e.g. the parentheses in prose. */
  around?: readonly [string, string];
}

/**
 * A dollar figure beside a public ZEC amount, with a chip that flips it between its original
 * basis and today's value.
 *
 * The server and a reader without JavaScript get exactly the figure the page always printed and
 * no control: the chip appears only after hydration, and only when flipping would change what is
 * shown. The choice is React state, so it is stored nowhere and resets on every load.
 */
export function UsdThenNow({
  then,
  now,
  thenBasis,
  thenWord = "then",
  className,
  thenTitle,
  around,
}: UsdThenNowProps) {
  const hydrated = useHydrated();
  const [showNow, setShowNow] = useState(false);
  const chip = hydrated && usdFlipChanges(then, now);
  const figure = chip && showNow && now !== null ? now : then;
  return (
    <span
      // The figure and its chip stay on one line; the ZEC amount before them may still wrap.
      className={chip ? [className, "whitespace-nowrap"].filter(Boolean).join(" ") : className}
      title={chip && showNow ? NOW_BASIS : thenTitle}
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
          thenWord={thenWord}
          thenBasis={thenBasis}
          nowBasis={NOW_BASIS}
          className="ml-1.5"
        />
      ) : null}
    </span>
  );
}
