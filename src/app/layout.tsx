import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { THEME_BOOT_SCRIPT } from "@/lib/theme";
import { CommandPalette } from "@/components/CommandPalette";
import { DismissPopovers } from "@/components/DismissPopovers";
import { ThemeRestore } from "@/components/ThemeRestore";
import { TestnetBanner } from "@/components/TestnetBanner";
import { SiteNotice } from "@/components/SiteNotice";
import { Zeno } from "@/features/agent/Zeno";
import { ZenoBubble } from "@/features/agent/bubble/ZenoBubble";
import { isAgentEnabled } from "@/lib/agent";
import { isTestnet } from "@/lib/network";
import { isPublicStage, siteUrl } from "@/lib/site";
import { currentSiteNotice } from "@/lib/site-notice";
import { siteShareImages, siteShareName, siteTwitterCard } from "@/lib/share-card";

/**
 * The terminal face. Self-hosted (CSP allows only `font-src 'self'`), one family
 * for every role — the design system is single-voice mono. Weights 400/700/800;
 * `font-semibold` (600) resolves to 700 by CSS font matching, which is intended.
 * Cut from the full faces by `brand/subset-web-fonts.py`; the rest is `jetbrainsMonoMore`.
 */
const jetbrainsMono = localFont({
  src: [
    { path: "../../public/fonts/JetBrainsMono-Regular.woff2", weight: "400", style: "normal" },
    { path: "../../public/fonts/JetBrainsMono-Bold.woff2", weight: "700", style: "normal" },
    { path: "../../public/fonts/JetBrainsMono-ExtraBold.woff2", weight: "800", style: "normal" },
  ],
  variable: "--font-jetbrains",
  display: "swap",
  // No size-adjusted Arial while the file downloads: scaled to the mono's width it wraps
  // headings and tabs on a phone, then reflows when the real face lands.
  adjustFontFallback: false,
});

/**
 * The face's other characters (Cyrillic, Vietnamese, rare symbols), for a name written on the chain
 * in another alphabet. `unicode-range` keeps a page from downloading them until it prints one; the
 * value is what `brand/subset-web-fonts.py` prints, and the font loader needs it as a literal.
 */
const jetbrainsMonoMore = localFont({
  src: [
    { path: "../../public/fonts/JetBrainsMono-Regular-more.woff2", weight: "400", style: "normal" },
    { path: "../../public/fonts/JetBrainsMono-Bold-more.woff2", weight: "700", style: "normal" },
    {
      path: "../../public/fonts/JetBrainsMono-ExtraBold-more.woff2",
      weight: "800",
      style: "normal",
    },
  ],
  variable: "--font-jetbrains-more",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+18F-190, U+192, U+19B, U+1A0-1A1, U+1AF-1B0, U+1CD-1DC, U+1E6-1E7, U+1EA-1EB, U+1F4-1F5, U+1FC-1FF, U+218-21B, U+232-233, U+237, U+259, U+25B, U+2B9-2BA, U+2BC, U+2C6-2C7, U+2C9, U+2D8-2DD, U+2F3, U+2F7, U+300-304, U+306-30C, U+30F, U+312, U+31B, U+323, U+325-328, U+336-338, U+401-40C, U+40E-44F, U+451-45C, U+45E-45F, U+490-493, U+49A-49B, U+4A2-4A3, U+4AE-4B1, U+4B6-4B7, U+4BA-4BB, U+4D8-4D9, U+4DC-4DF, U+4E4-4E9, U+4F4-4F5, U+AEA, U+1E80-1E85, U+1E9E, U+1EA0-1EF9, U+2400-2421, U+2423-2424, U+266D, U+266F, U+2687, U+26A0-26A1, U+2916, U+294A, U+2987-2988, U+2A00, U+2A05-2A06, U+2B58, U+E0A0-E0A2, U+E0B0-E0B3, U+FE62, U+FEFF, U+FF5B, U+FF5D, U+FFFD, U+16910, U+1D538-1D539, U+1D53B-1D53E, U+1D540-1D544, U+1D546, U+1D54A-1D550, U+1D552-1D56B",
    },
  ],
});

/**
 * The title names the network on testnet so a browser tab, a bookmark and a share card can
 * never present testnet as the real site — the metadata-level half of the banner's job.
 */
const siteTitle = isTestnet
  ? "shieldedscan — Zcash Testnet Explorer"
  : "shieldedscan — Zcash Block Explorer";
const siteDescription = isTestnet
  ? "Zcash TESTNET explorer — coins here have no value. The privacy-first mainnet explorer is at shieldedscan.xyz."
  : "Cypherpunk Zcash block explorer. Explore shielded pools, cross-chain flows and network analytics.";

export const metadata: Metadata = {
  title: {
    default: siteTitle,
    template: isTestnet ? "%s · shieldedscan testnet" : "%s · shieldedscan",
  },
  description: siteDescription,
  metadataBase: new URL(siteUrl),
  // No web app manifest, deliberately: an installable site makes Chrome list this origin in its
  // site-data dialog, which reads like data this site stored. Nothing here is a PWA, and the
  // icons come from `icon.png` and the JSON-LD below.
  // The share image, site name and card kind live in `lib/share-card.ts`, because Next replaces
  // this object on any page that sets its own `openGraph` (see `pageShareMetadata`).
  openGraph: {
    type: "website",
    siteName: siteShareName,
    title: siteTitle,
    description: siteDescription,
    images: siteShareImages,
  },
  twitter: { card: siteTwitterCard },
  // Testnet is never indexable, whatever the stage. The same rule lives in robots.ts and the
  // X-Robots-Tag in next.config.ts, because each surface reaches a different consumer.
  robots: isPublicStage && !isTestnet ? undefined : { index: false, follow: false },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // `suppressHydrationWarning` is scoped to this element's attributes: the head script below
    // stamps `data-theme` before React hydrates, so the attribute React sees differs from the
    // one it rendered. It does not reach the children.
    // The font variable sits on <html>: `--font-term` is declared on :root and reads it there,
    // so a variable set only on <body> leaves the root on the fallback stack.
    <html
      lang="en"
      className={`${jetbrainsMono.variable} ${jetbrainsMonoMore.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* Stamps the chosen colour theme before first paint, so a violet reader never sees a
            green flash. Under 400 bytes, try/catch'd, and it writes only a known theme id —
            see THEME_BOOT_SCRIPT. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="flex min-h-screen flex-col antialiased">
        {/*
          Organization data, for the logo Google shows beside a brand. A favicon only feeds
          the small search-result icon; `logo` must be a raster of at least 112px, hence the
          512. The CSP permits it: `script-src` already allows Next's inline hydration payload.
        */}
        <script
          type="application/ld+json"
          // Serialised, then `<` escaped: `JSON.stringify` does not escape `<`, so a field
          // containing `</script>` would close the element. Every field is a build-time constant
          // today; the escape keeps this safe if a chain-derived field is ever added.
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "Organization",
              name: isTestnet ? "shieldedscan testnet" : "shieldedscan",
              url: siteUrl,
              logo: `${siteUrl}/icon-512.png`,
              description: siteDescription,
            }).replace(/</g, "\\u003c"),
          }}
        />
        <a
          href="#main"
          className="panel sr-only px-4 py-2 text-sm focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-30"
        >
          Skip to content
        </a>
        <TestnetBanner />
        <SiteNotice rendered={currentSiteNotice()} />
        <SiteNav />
        <main id="main" className="mx-auto min-h-[60vh] w-full max-w-6xl flex-1 px-6 pb-16">
          {children}
        </main>
        <SiteFooter />
        {/* Before the palette, so the palette's scrim paints over an open Zeno panel. */}
        {isAgentEnabled && <ZenoBubble head={<Zeno variant="head" className="w-11 sm:w-10" />} />}
        <CommandPalette />
        {/* Closes `<details data-popover>` menus on an outside click or Escape. Pure
            enhancement: with no JavaScript they still open and still choose. */}
        <DismissPopovers />
        <ThemeRestore />
      </body>
    </html>
  );
}
