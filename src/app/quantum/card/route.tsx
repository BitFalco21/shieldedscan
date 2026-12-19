import { ImageResponse } from "next/og";
import { NextResponse, type NextRequest } from "next/server";
import { getDataSource } from "@/data";
import { QuantumCard, QUANTUM_CARD_SIZE } from "@/features/og/quantum-card";
import { quantumCardFacts } from "@/features/og/quantum-card-facts";
import { JBM_EXTRABOLD_B64, JBM_REGULAR_B64 } from "@/features/og/fonts.generated";
import { isTestnet } from "@/lib/network";
import { nullIfTransientOrUnmounted } from "@/lib/transient-upstream";

/**
 * The /quantum share card: the key-on-chain share at the block it was read, the post-quantum
 * balance and the size of a post-quantum spend. The card prints its block and day, so five
 * minutes of shared cache is visibly dated rather than silently stale. Without a stored split the
 * link previews as the site's own card.
 */
export const dynamic = "force-dynamic";

const FONTS = [
  {
    name: "JBM",
    data: Buffer.from(JBM_REGULAR_B64, "base64"),
    weight: 400 as const,
    style: "normal" as const,
  },
  {
    name: "JBM",
    data: Buffer.from(JBM_EXTRABOLD_B64, "base64"),
    weight: 800 as const,
    style: "normal" as const,
  },
];

function siteCardRedirect(request: NextRequest): Response {
  return NextResponse.redirect(new URL("/og.png", request.url), {
    status: 302,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET(request: NextRequest): Promise<Response> {
  // Mainnet's page, so mainnet's card: absent on testnet, like /quantum.
  if (isTestnet) return new Response(null, { status: 404 });
  // An API from before the route answers 404: the site's card until it ships, as on the page.
  const read = await nullIfTransientOrUnmounted(() => getDataSource().getQuantumChainAnalytics());
  const facts = read === null ? null : quantumCardFacts(read);
  if (facts === null) return siteCardRedirect(request);
  return new ImageResponse(<QuantumCard facts={facts} />, {
    ...QUANTUM_CARD_SIZE,
    fonts: FONTS,
    headers: { "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=600" },
  });
}
