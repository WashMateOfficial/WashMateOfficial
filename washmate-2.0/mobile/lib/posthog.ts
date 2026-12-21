import PostHog from "posthog-react-native";

// This is a public PostHog project ingestion key (safe for client apps), not a personal API secret.
// EAS can override it at build time; the fallback keeps analytics enabled on configured builds.
const token = process.env.EXPO_PUBLIC_POSTHOG_API_KEY?.trim() || "phc_BSQpQLkwQ3W43XPWVt7hzRA5ktrVXKcGdxifYcUPhUyn";
const host = process.env.EXPO_PUBLIC_POSTHOG_HOST?.trim() || "https://us.i.posthog.com";

if (!token && __DEV__) {
  console.error(
    "EXPO_PUBLIC_POSTHOG_API_KEY variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once EXPO_PUBLIC_POSTHOG_API_KEY is configured"
  );
}

export const posthog: PostHog | null = token
  ? new PostHog(token, {
      host,
      captureAppLifecycleEvents: true,
      flushAt: 20,
      flushInterval: 10000,
      maxBatchSize: 100,
      maxQueueSize: 1000,
      requestTimeout: 10000,
      fetchRetryCount: 3,
    })
  : null;
