import { useId } from "react";

/**
 * The site's diagonal hatch for what the chain encrypts, filling its parent. Drawn rather than the
 * `.veil` gradient, which an image cannot carry.
 */
export function Hatch() {
  // React's ids carry punctuation a `url(#…)` reference may not survive.
  const id = `veil-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <svg aria-hidden className="absolute inset-0 h-full w-full text-green">
      <pattern
        id={id}
        width={16}
        height={16}
        patternUnits="userSpaceOnUse"
        patternTransform="rotate(45)"
      >
        <rect width={8} height={16} fill="currentColor" opacity={0.05} />
      </pattern>
      <rect width="100%" height="100%" rx={6} fill={`url(#${id})`} />
    </svg>
  );
}
