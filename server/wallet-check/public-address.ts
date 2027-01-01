import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { BlockList, isIPv6, type LookupFunction } from "node:net";

/**
 * A server's name is only as good as its DNS: one that points inside our own network must not make
 * this process knock there.
 */
const PRIVATE = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const)
  PRIVATE.addSubnet(net, bits, "ipv4");
// Of IPv6, only global unicast (2000::/3) is public; IPv4 written inside IPv6 is checked as IPv4.
const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet("2000::", 3, "ipv6");

export function isPublicAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped !== undefined) return !PRIVATE.check(mapped, "ipv4");
  return isIPv6(address) ? GLOBAL_V6.check(address, "ipv6") : !PRIVATE.check(address, "ipv4");
}

/** `dns.lookup` for a connection, without the addresses that are not public. */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, found) => {
    const addresses = (found as LookupAddress[] | undefined)?.filter((a) =>
      isPublicAddress(a.address),
    );
    const first = addresses?.[0];
    if (error !== null || addresses === undefined || first === undefined) {
      callback(error ?? new Error("no public address"), "", 0);
      return;
    }
    if (options.all === true) callback(null, addresses);
    else callback(null, first.address, first.family);
  });
};
