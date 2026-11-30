import { COUNTRY_CODES } from "./country-codes.generated";

/**
 * The ISO 3166-1 alpha-2 code for a GeoIP country name, lower case, or null for a name the table
 * does not hold. The flag files under `public/flags/` are named by it.
 */
export function countryCodeOf(country: string | null): string | null {
  if (country === null) return null;
  return COUNTRY_CODES[country] ?? null;
}
