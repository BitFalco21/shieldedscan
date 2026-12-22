import { siteCardRedirect } from "@/app/_shared/route-responses";
import { getDataSource } from "@/data";
import { QuantumCard, QUANTUM_CARD_SIZE } from "@/features/og/quantum-card";
import { quantumCardFacts } from "@/features/og/quantum-card-facts";
import { cardResponse } from "@/features/og/card-response";
import { isTestnet } from "@/lib/network";
import { nullIfTransientOrUnmounted } from "@/lib/transient-upstream";

/**
 * The /quantum share card: the key-on-chain share at the block it was read, the post-quantum
 * balance and the size of a post-quantum spend. The card prints its block and day, so five
 * minutes of shared cache is visibly dated rather than silently stale. Without a stored split the
 * link previews as the site's own card.
 */
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  // Mainnet's page, so mainnet's card: absent on testnet, like /quantum.
  if (isTestnet) return new Response(null, { status: 404 });
  // An API from before the route answers 404: the site's card until it ships, as on the page.
  const read = await nullIfTransientOrUnmounted(() => getDataSource().getQuantumChainAnalytics());
  const facts = read === null ? null : quantumCardFacts(read);
  if (facts === null) return siteCardRedirect();
  return cardResponse(<QuantumCard facts={facts} />, QUANTUM_CARD_SIZE, {
    freshSeconds: 300,
    staleSeconds: 600,
  });
}
