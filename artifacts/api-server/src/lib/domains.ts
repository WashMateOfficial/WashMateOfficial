// Order matters: explicit public URL configuration wins over Vercel's
// automatically injected deployment hostnames.
const DOMAIN_ENV_VARS = [
  "REPLIT_DOMAINS",
  "ALLOWED_DOMAINS",
  "VERCEL_PROJECT_PRODUCTION_URL",
  "VERCEL_BRANCH_URL",
  "VERCEL_URL",
] as const;

const APP_URL_ENV_VARS = [
  "WASHMATE_APP_URL",
  "NEXT_PUBLIC_SITE_URL",
  "VERCEL_PROJECT_PRODUCTION_URL",
  "VERCEL_URL",
] as const;

/**
 * Resolve the public base URL used for hosted checkout return links.
 * Vercel supplies VERCEL_URL on deployments, so a missing custom URL no
 * longer leaves checkout dependent on the retired Replit domain variable.
 */
export function getPublicAppUrl(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  for (const name of APP_URL_ENV_VARS) {
    const candidate = (env[name] ?? "").split(",")[0]?.trim();
    if (!candidate) continue;

    try {
      const url = new URL(candidate.includes("://") ? candidate : `https://${candidate}`);
      const isLocalDevelopment =
        env.NODE_ENV !== "production" &&
        (url.hostname === "localhost" || url.hostname === "127.0.0.1");
      if (url.protocol !== "https:" && !(isLocalDevelopment && url.protocol === "http:")) {
        continue;
      }
      return url.origin;
    } catch {
      // Ignore malformed optional configuration and try the next source.
    }
  }
  return undefined;
}

/**
 * Hostnames (no scheme) allowed for credentialed CORS and Clerk proxying.
 */
export function deploymentDomains(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const domains = new Set<string>();
  for (const name of DOMAIN_ENV_VARS) {
    for (const domain of (env[name] ?? "").split(",")) {
      const trimmed = domain.trim().toLowerCase();
      if (trimmed) domains.add(trimmed);
    }
  }
  return [...domains];
}
