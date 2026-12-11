import { useEffect } from "react";
import { Stack, usePathname } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { PostHogProvider, usePostHog } from "posthog-react-native";
import { posthog } from "../lib/posthog";

function ScreenAnalytics() {
  const posthogClient = usePostHog();
  const pathname = usePathname();

  useEffect(() => {
    if (pathname) posthogClient.capture("screen_viewed", { screen_name: pathname });
  }, [pathname, posthogClient]);

  return null;
}

export default function RootLayout() {
  return (
    <PostHogProvider client={posthog} autocapture={{ captureScreens: false, captureTouches: false }}>
      <StatusBar style="dark" />
      <ScreenAnalytics />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: "#F7F8FA" } }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="book" options={{ headerShown: true, title: "Start a booking" }} />
        <Stack.Screen name="orders" options={{ headerShown: true, title: "Your orders" }} />
        <Stack.Screen name="account" options={{ headerShown: true, title: "Your account" }} />
      </Stack>
    </PostHogProvider>
  );
}
