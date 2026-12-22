// Order matters: explicit public URL configuration wins over hosting-platform
// deployment hostnames. Render and Vercel values are injected by their runtimes.
const DOMAIN_ENV_VARS = [
  "REPLIT_DOMAINS",
  "ALLOWED_DOMAINS",
  "RENDER_EXTERNAL_HOSTNAME",
  "VERCEL_PROJECT_PRODUCTION_URL",
  "VERCEL_BRANCH_URL",
  "VERCEL_URL",
] as const;

const APP_URL_ENV_VARS = [
  "WASHMATE_APP_URL",
  "NEXT_PUBLIC_SITE_URL",
  "RENDER_EXTERNAL_URL",
  "RENDER_EXTERNAL_HOSTNAME",
  "VERCEL_PROJECT_PRODUCTION_URL",
  "VERCEL_URL",
] as const;

/**
 * Resolve the public base URL used for hosted checkout return links.
 * Render and Vercel provide deployment URLs automatically; an explicit
 * WashMate URL remains preferred for a stable custom domain.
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
