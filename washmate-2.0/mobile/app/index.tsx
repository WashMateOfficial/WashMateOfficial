import { Link } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

const navy = "#142A43";
const blue = "#2878C8";

function ActionLink({ href, title, detail }: { href: "/book" | "/orders" | "/account"; title: string; detail: string }) {
  return (
    <Link href={href} asChild>
      <Pressable style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
        <View style={styles.actionCopy}>
          <Text style={styles.actionTitle}>{title}</Text>
          <Text style={styles.actionDetail}>{detail}</Text>
        </View>
        <Text style={styles.chevron}>›</Text>
      </Pressable>
    </Link>
  );
}

export default function HomeScreen() {
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <View style={styles.topline}>
        <Text style={styles.brand}>WashMate</Text>
        <Text style={styles.beta}>CUSTOMER APP</Text>
      </View>
      <View style={styles.hero}>
        <Text style={styles.eyebrow}>LAUNDRY DAY, SIMPLIFIED</Text>
        <Text style={styles.heading}>Fresh laundry.{ "\n" }Less to worry about.</Text>
        <Text style={styles.subheading}>Arrange a laundry pickup, pay securely, and keep track of your order.</Text>
        <Link href="/book" asChild>
          <Pressable style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
            <Text style={styles.primaryButtonText}>Start a booking</Text>
          </Pressable>
        </Link>
      </View>
      <Text style={styles.sectionTitle}>Your WashMate</Text>
      <ActionLink href="/book" title="Start a booking" detail="Arrange a pickup and continue to secure Stripe checkout" />
      <ActionLink href="/orders" title="Order status" detail="See your orders after Stripe confirms payment" />
      <ActionLink href="/account" title="Account" detail="Sign in and manage your customer account" />
      <View style={styles.notice}>
        <Text style={styles.noticeTitle}>Secure checkout</Text>
        <Text style={styles.noticeText}>Bookings are sent to the WashMate server. Stripe-hosted Checkout handles card entry, and your order appears after the server verifies payment.</Text>
      </View>
      <Text style={styles.footer}>WashMate · Customer app</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 24, paddingTop: 30, paddingBottom: 48, gap: 16 },
  topline: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  brand: { color: navy, fontSize: 25, fontWeight: "800", letterSpacing: -0.8 },
  beta: { color: blue, fontSize: 10, fontWeight: "800", letterSpacing: 1.2, backgroundColor: "#E8F2FC", paddingHorizontal: 10, paddingVertical: 7, borderRadius: 20 },
  hero: { backgroundColor: navy, borderRadius: 24, padding: 24, marginTop: 12, gap: 14 },
  eyebrow: { color: "#A9D2F8", fontSize: 10, fontWeight: "800", letterSpacing: 1.6 },
  heading: { color: "#FFFFFF", fontSize: 34, lineHeight: 39, fontWeight: "800", letterSpacing: -1.2 },
  subheading: { color: "#D8E4F0", fontSize: 15, lineHeight: 22, maxWidth: 280 },
  primaryButton: { backgroundColor: "#FFFFFF", borderRadius: 13, paddingVertical: 14, paddingHorizontal: 18, alignSelf: "flex-start", marginTop: 5 },
  primaryButtonText: { color: navy, fontWeight: "800", fontSize: 14 },
  sectionTitle: { color: navy, fontSize: 19, fontWeight: "800", marginTop: 8 },
  action: { backgroundColor: "#FFFFFF", borderRadius: 16, padding: 17, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderWidth: 1, borderColor: "#E8EDF2" },
  actionCopy: { flex: 1, gap: 4 },
  actionTitle: { color: navy, fontSize: 15, fontWeight: "700" },
  actionDetail: { color: "#697887", fontSize: 12 },
  chevron: { color: blue, fontSize: 27, marginLeft: 12 },
  pressed: { opacity: 0.72 },
  notice: { backgroundColor: "#FFF8E8", borderColor: "#F1E0B5", borderWidth: 1, borderRadius: 14, padding: 16, gap: 5, marginTop: 4 },
  noticeTitle: { color: "#77510B", fontSize: 13, fontWeight: "800" },
  noticeText: { color: "#77510B", fontSize: 12, lineHeight: 18 },
  footer: { color: "#8793A0", textAlign: "center", fontSize: 11, marginTop: 8 },
});
