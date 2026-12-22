import type { NextConfig } from "next";
import { cloudflareCacheHeader, EDGE_CACHE_POLICIES, edgeCacheHeaders } from "./src/lib/edge-cache";
import { securityHeaders } from "./src/lib/security-headers";

/**
 * A relative import, not the `@/` alias: `next.config.ts` is loaded before the tsconfig
 * path mapping is available. `NEXT_PUBLIC_STAGE` and `NEXT_PUBLIC_NETWORK` are read directly for
 * the same reason; both are baked in at build time, like `robots.ts`, so changing either is a
 * redeploy.
 */
const nextConfig: NextConfig = {
  // A self-contained server for the self-host image (`selfhost/Dockerfile.web`). Netlify never
  // sets the variable: its adapter makes its own standalone build (see netlify.toml).
  ...(process.env.NEXT_STANDALONE === "1" ? { output: "standalone" as const } : {}),
  // Nothing here uses `next/image`, and its resizer is otherwise a public endpoint doing work on request.
  images: { unoptimized: true },
  experimental: {
    // Next writes every cached API answer to disk and never deletes one: a file per transaction
    // looked up, on the server's own disk. In memory they live in a cache that is bounded.
    ...(process.env.NEXT_STANDALONE === "1" ? { isrFlushToDisk: false } : {}),
    // Turbopack's persistent build cache serialises the server's environment, secrets
    // included, into .next/cache. Builds stay correct without it; they are only slower.
    turbopackFileSystemCacheForBuild: false,
  },
  // The page was named "coins waking up" for its first week; old links keep working.
  async redirects() {
    return [{ source: "/awakenings", destination: "/revived-supply", permanent: true }];
  },
  async headers() {
    return [
      {
        // Every path, including the not-found boundary and metadata routes. `netlify.toml`
        // mirrors these for the CDN's static layer.
        source: "/:path*",
        // Indexable only when public and mainnet: testnet runs with NEXT_PUBLIC_STAGE=public
        // but is never indexed. Same rule as robots.ts and the layout metadata.
        // Plain http only when the origin says so: unset (local work, CI) keeps every header.
        headers: securityHeaders(
          process.env.NEXT_PUBLIC_STAGE === "public" &&
            process.env.NEXT_PUBLIC_NETWORK !== "testnet",
          { plainHttp: process.env.NEXT_PUBLIC_SITE_URL?.startsWith("http://") === true },
        ),
      },
      // After the security headers, which they add to rather than replace.
      ...EDGE_CACHE_POLICIES.map((policy) => ({
        source: policy.source,
        headers: edgeCacheHeaders(policy),
      })),
      // Only the server we run: its Caddy removes this from a 5xx, which Netlify would not.
      ...(process.env.NEXT_STANDALONE === "1"
        ? EDGE_CACHE_POLICIES.map((policy) => ({
            source: policy.source,
            missing: [
              { type: "header" as const, key: "rsc" },
              { type: "query" as const, key: "_rsc" },
            ],
            headers: [cloudflareCacheHeader(policy)],
          }))
        : []),
    ];
  },
};

export default nextConfig;
