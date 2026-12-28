import { getPosthog } from "./lib/posthog";

// Starts a deferred, shared PostHog load. The SDK is split out of the
// initial shared route bundle and initialized during browser idle time.
void getPosthog();
