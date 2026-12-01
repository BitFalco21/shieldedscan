import { HOSTING_MARKS } from "@/components/hosting-marks.generated";

/**
 * Which provider's mark a hosting network takes, by the organisation name GeoLite2 gives its
 * autonomous system ("OVH SAS", "AMAZON-02", "The Constant Company, LLC"). Matched on the name a
 * provider registers its networks under, never on a guess: an organisation matching no pattern
 * gets no logo, and a pattern is kept narrow enough that it cannot catch an unrelated company
 * (Google Fiber, an ISP, is not Google Cloud).
 */
const PROVIDERS: ReadonlyArray<[RegExp, string]> = [
  [/\bovh\b/i, "ovh"],
  [/digitalocean/i, "digitalocean"],
  [/^amazon(\.com|-\d+|\b)|amazon web services|^aws\b/i, "amazonwebservices"],
  [/^google( llc$| cloud|-cloud)/i, "googlecloud"],
  [/hetzner/i, "hetzner"],
  [/netcup/i, "netcup"],
  [/akamai|linode/i, "akamai"],
  [/vultr|the constant company|choopa/i, "vultr"],
  [/contabo/i, "contabo"],
  [/alibaba|aliyun/i, "alibabacloud"],
  [/oracle/i, "oracle"],
  [/cloudflare/i, "cloudflare"],
  [/scaleway|^online s\.a\.s/i, "scaleway"],
  [/ionos|1&1/i, "ionos"],
  [/hostinger/i, "hostinger"],
  [/upcloud/i, "upcloud"],
  [/\bat&t\b|^att-/i, "atandt"],
];

/** The mark slug for a hosting network's organisation name, or null when no provider matches. */
export function hostingProviderOf(org: string | null): string | null {
  if (org === null) return null;
  const hit = PROVIDERS.find(([pattern]) => pattern.test(org));
  return hit && HOSTING_MARKS[hit[1]] ? hit[1] : null;
}
