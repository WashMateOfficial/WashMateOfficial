import { useEffect, useRef } from "react";
import { Stack, usePathname } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { PostHogProvider } from "posthog-react-native";
import { posthog } from "../lib/posthog";

function ScreenAnalytics() {
  const pathname = usePathname();
  const previousPathname = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (previousPathname.current !== pathname && pathname) {
      posthog?.screen(pathname, { previous_screen: previousPathname.current ?? null });
      posthog?.capture("mobile_screen_view", { screen_name: pathname });
      if (pathname.replace(/^\//, "") === "book") {
        posthog?.capture("booking_started", { platform: "mobile" });
      }
      previousPathname.current = pathname;
    }
  }, [pathname]);

  return null;
}

export default function RootLayout() {
  const appTree = (
    <>
      <StatusBar style="dark" />
      <ScreenAnalytics />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: "#F7F8FA" } }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="book" options={{ headerShown: true, title: "Start a booking" }} />
        <Stack.Screen name="orders" options={{ headerShown: true, title: "Your orders" }} />
        <Stack.Screen name="account" options={{ headerShown: true, title: "Your account" }} />
      </Stack>
    </>
  );

  return posthog ? (
    <PostHogProvider client={posthog} autocapture={{ captureScreens: false, captureTouches: false }}>
      {appTree}
    </PostHogProvider>
  ) : appTree;
}
