import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";

export default function RootLayout() {
  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: "#F7F8FA" } }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="book" options={{ headerShown: true, title: "Start a booking" }} />
        <Stack.Screen name="orders" options={{ headerShown: true, title: "Your orders" }} />
        <Stack.Screen name="account" options={{ headerShown: true, title: "Your account" }} />
      </Stack>
    </>
  );
}
