import { useEffect } from "react";
import { StyleSheet, Text, View } from "react-native";
import { usePostHog } from "posthog-react-native";

export default function BookingPreviewScreen() {
  const posthog = usePostHog();
  useEffect(() => { posthog.capture("booking_started", { platform: "mobile" }); }, [posthog]);

  return (
    <View style={styles.page}>
      <Text style={styles.kicker}>BOOKING PREVIEW</Text>
      <Text style={styles.title}>Plan your laundry pickup</Text>
      <Text style={styles.body}>The booking experience is being connected to WashMate's service-area rules, provider availability, and server-calculated quotes.</Text>
      <View style={styles.notice}>
        <Text style={styles.noticeTitle}>Not accepting live orders</Text>
        <Text style={styles.body}>This screen is a design and navigation preview only. It does not submit an order, reserve a pickup, or charge a payment method.</Text>
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  page: { flex: 1, padding: 24, gap: 14, backgroundColor: "#F7F8FA" },
  kicker: { color: "#2878C8", fontSize: 11, fontWeight: "800", letterSpacing: 1.3 },
  title: { color: "#142A43", fontSize: 27, lineHeight: 33, fontWeight: "800" },
  body: { color: "#536476", fontSize: 15, lineHeight: 23 },
  notice: { backgroundColor: "#FFF8E8", borderRadius: 14, padding: 17, gap: 8, marginTop: 8 },
  noticeTitle: { color: "#77510B", fontSize: 14, fontWeight: "800" },
});
