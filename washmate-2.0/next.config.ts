import path from "node:path";
import type { NextConfig } from "next";

const posthogHost = process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com";
const posthogApiHost = new URL(posthogHost).hostname;
const posthogAssetsHost = posthogApiHost.replace(".i.posthog.com", "-assets.i.posthog.com");

const nextConfig: NextConfig = {
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      { source: "/ingest/static/:path*", destination: `https://${posthogAssetsHost}/static/:path*` },
      { source: "/ingest/array/:path*", destination: `https://${posthogAssetsHost}/array/:path*` },
      { source: "/ingest/:path*", destination: `https://${posthogApiHost}/:path*` },
    ];
  },
  poweredByHeader: false,
  // The Render service builds from washmate-2.0 while the repository root
  // also contains a lockfile. Keep tracing rooted at the repository boundary.
  outputFileTracingRoot: path.resolve(process.cwd(), ".."),
};

export default nextConfig;
