import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import {
  classifyZcashAddress,
  transparentTargetOfUnified,
  decodeUnifiedAddress,
  parseZnsName,
  postQuantumAddress,
  type ZnsRegistration,
} from "@/domain";
import { getDataSource } from "@/data";
import { SubjectUnavailable } from "@/components/SubjectUnavailable";
import { ShieldedAddressPage } from "@/features/address/ShieldedAddressPage";
import { TransparentAddressPage } from "@/features/address/TransparentAddressPage";
import { PostQuantumAddressPage } from "@/features/address/PostQuantumAddressPage";
import { shortHash } from "@/lib/format";
import { isTestnet } from "@/lib/network";
import { nullIfTransient } from "@/lib/transient-upstream";
import { cursorNavHrefs, type CursorStep } from "@/app/_shared/cursor-nav";

// Tip-sensitive: skip Next's fetch Data Cache (ARCHITECTURE.md, "Caching and freshness").
export const fetchCache = "force-no-store";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ addr: string }>;
}): Promise<Metadata> {
  const { addr } = await params;
  return { title: `Address ${shortHash(addr, 8)}` };
}

/**
 * The address itself is the page's subject: if it cannot be read, the page says so under the
 * address rather than claiming it does not exist. Its history (the heaviest read on the site)
 * and the tip are a section: the balances stand without them.
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ addr: string }>;
  searchParams: Promise<{ before?: string; after?: string; name?: string }>;
}) {
  const { addr } = await params;
  const { before, after, name } = await searchParams;
  // A shielded address is answered before any lookup: there is nothing to look up by design,
  // and the node can reject a valid `u1…` as malformed. `/v1` and `/chain/search` answer from
  // the same classifier.
  const kind = classifyZcashAddress(addr);
  // A `tu` address with one transparent receiver alone is that address; never the shielded page.
  const transparentTarget = kind === null ? transparentTargetOfUnified(addr) : null;
  if (transparentTarget !== null) redirect(`/address/${transparentTarget}`);
  const data = getDataSource();
  if (kind === "sapling" || kind === "unified") {
    return (
      <ShieldedAddressPage
        address={addr}
        kind={kind}
        searchedName={
          kind === "unified" && !isTestnet ? await searchedName(data, name, addr) : null
        }
      />
    );
  }
  const readHistory = (address: string) =>
    Promise.all([
      nullIfTransient(() => data.getAddressTransactions(address, { before, after, limit: 10 })),
      nullIfTransient(() => data.getChainInfo()),
    ]);
  // Asked for beside the address, so a reader waits for the slower of the two and not for both.
  // Its failure counts only if the address turns out to exist.
  const early = kind === "transparent" ? readHistory(addr) : null;
  early?.catch(() => {});
  const known = await nullIfTransient(() => data.getAddress(addr));
  if (known === null) {
    return (
      <SubjectUnavailable
        breadcrumb={[{ label: "HOME", href: "/" }, { label: "ADDRESS" }]}
        subject={addr}
        what="This address"
      />
    );
  }
  if (known?.kind === "transparent" || known?.kind === "post-quantum") {
    const [page, chain] = await (early !== null && known.address === addr
      ? early
      : readHistory(known.address));
    const loaded = page !== null && chain !== null ? page : null;
    const base = `/address/${encodeURIComponent(known.address)}`;
    const href = (step?: CursorStep) =>
      step ? `${base}?${step.name}=${encodeURIComponent(step.value)}` : base;
    const history = {
      txs: loaded?.items ?? null,
      now: chain?.lastBlockTimestamp ?? null,
      priceUsd: chain?.priceUsd ?? null,
      ...cursorNavHrefs(loaded ?? { nextCursor: null, prevCursor: null }, href),
    };
    if (known.kind === "post-quantum") {
      // The history is matched on the lock's canonical address, which every entry carries.
      const decoded = decodeUnifiedAddress(known.address);
      const network = decoded?.network ?? (isTestnet ? "testnet" : "mainnet");
      const canonical = postQuantumAddress(known.lock, network) ?? known.address;
      return (
        <PostQuantumAddressPage
          info={known}
          canonicalAddress={canonical}
          hasOrchard={decoded?.receivers.some((r) => r.kind === "orchard") ?? false}
          expiry={decoded?.expiry ?? null}
          {...history}
        />
      );
    }
    return <TransparentAddressPage info={known} {...history} />;
  }
  // The API can still answer with a shielded kind (the fixture source does); render it the
  // same way rather than treating it as unknown.
  if (known) {
    return <ShieldedAddressPage address={known.address} kind={known.kind} />;
  }
  notFound();
}

/**
 * The name a reader searched to arrive here, only if the registry still points it at this
 * address. Re-asked rather than trusted from the URL, so a hand-made link cannot put a name on
 * an address page. Any failure — outage, withheld, a miss, a different address — shows nothing:
 * an absent chip is the honest rendering, and "no name" would be a claim we did not check.
 */
async function searchedName(
  data: ReturnType<typeof getDataSource>,
  raw: string | undefined,
  address: string,
): Promise<ZnsRegistration | null> {
  const asked = raw === undefined ? null : parseZnsName(raw);
  if (asked === null) return null;
  const lookup = await nullIfTransient(() => data.getZnsName(asked));
  const hit = lookup?.registrations[0];
  return hit && !lookup?.withheld && hit.address === address ? hit : null;
}
