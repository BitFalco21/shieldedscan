export interface TorLogoProps {
  /** Rendered height in px; the width follows the artwork's own proportions. */
  height: number;
  /** Empty where the text beside it already says Tor. */
  alt: string;
}

/**
 * The Tor Project's logo, the file it publishes at styleguide.torproject.org/brand-assets, unaltered.
 * An image rather than inline paths: the file carries ids, which must not repeat in a page. It names
 * the network the onion address is on; `/privacy` says whose trademark it is.
 */
export function TorLogo({ height, alt }: TorLogoProps) {
  return (
    // A small vector from our own origin: next/image has nothing to resize.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/brand/tor.svg"
      alt={alt}
      width={Math.round((height * 150.5) / 91.1)}
      height={height}
      loading="lazy"
      className="shrink-0"
    />
  );
}
