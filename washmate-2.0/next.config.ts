import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The Render service builds from washmate-2.0 while the repository root
  // also contains a lockfile. Keep tracing rooted at the repository boundary.
  outputFileTracingRoot: path.resolve(process.cwd(), ".."),
};

export default nextConfig;
