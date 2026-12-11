import PostHog from "posthog-react-native";

const apiKey = process.env.EXPO_PUBLIC_POSTHOG_API_KEY;

export const posthog = new PostHog(apiKey ?? "", {
  host: process.env.EXPO_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com",
  disabled: !apiKey,
  captureAppLifecycleEvents: Boolean(apiKey),
  autocapture: {
    captureScreens: false,
    captureTouches: false,
  },
  enableSessionReplay: false,
});
