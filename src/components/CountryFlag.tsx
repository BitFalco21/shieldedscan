import { countryCodeOf } from "@/lib/country-flag";

export interface CountryFlagProps {
  /** GeoIP's English country name, as the crawler stores it; null for an unplaced node. */
  country: string | null;
}

/**
 * A country's flag at 4:3, drawn before its name; a hollow box where the name maps to no flag, so
 * rows still line up and no flag is ever guessed.
 *
 * The flags are flag-icons (MIT) committed under `public/flags/`, served from our own origin like
 * every other image here. Decorative: the name beside it is what a screen reader hears.
 */
export function CountryFlag({ country }: CountryFlagProps) {
  const code = countryCodeOf(country);
  if (code === null) {
    return <span aria-hidden className="country-flag country-flag-none" data-flag="none" />;
  }
  return (
    // A committed SVG a few kilobytes long, from our own origin: next/image would add a loader
    // round trip for nothing.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/flags/${code}.svg`}
      alt=""
      aria-hidden
      width={16}
      height={12}
      loading="lazy"
      className="country-flag"
      data-flag={code}
    />
  );
}
