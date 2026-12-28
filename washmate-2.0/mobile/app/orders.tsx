import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Link } from "expo-router";
import { supabase, isSupabaseConfigured } from "../lib/supabase";

type Order = {
  id: string;
  order_number: number | null;
  status: string;
  total_cents: number;
  tax_cents: number | null;
  created_at: string;
};

function money(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export default function OrdersScreen() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [signedIn, setSignedIn] = useState(false);

  const loadOrders = useCallback(async () => {
    if (!supabase) {
      setError("WashMate account connection is not configured on this build.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      setSignedIn(false);
      setOrders([]);
      setLoading(false);
      return;
    }
    setSignedIn(true);
    const { data, error: queryError } = await supabase
      .from("orders")
      .select("id, order_number, status, total_cents, tax_cents, created_at")
      .eq("customer_id", user.id)
      .order("created_at", { ascending: false })
      .limit(50);
    if (queryError) setError("We couldn't load your orders. Please try again.");
    else setOrders((data ?? []) as Order[]);
    setLoading(false);
  }, []);

  useEffect(() => { void loadOrders(); }, [loadOrders]);

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.kicker}>YOUR WASHMATE ACCOUNT</Text>
      <Text style={styles.title}>Your orders</Text>
      <Text style={styles.body}>Track your bookings and payment status. The total may update when Stripe confirms payment.</Text>

      {!isSupabaseConfigured ? (
        <View style={styles.card}><Text style={styles.body}>The WashMate account connection is not configured on this build.</Text></View>
      ) : loading ? (
        <View style={styles.center}><ActivityIndicator color="#2878C8" /><Text style={styles.body}>Loading your orders…</Text></View>
      ) : !signedIn ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Sign in to view your orders</Text>
          <Link href="/account" asChild><Pressable style={styles.button}><Text style={styles.buttonText}>Sign in or create account</Text></Pressable></Link>
        </View>
      ) : error ? (
        <View style={styles.card}><Text style={styles.error}>{error}</Text><Pressable onPress={() => void loadOrders()} style={styles.secondary}><Text style={styles.secondaryText}>Try again</Text></Pressable></View>
      ) : orders.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>No orders yet</Text>
          <Text style={styles.body}>When you submit a booking, it appears here. After a washer claims it, WashMate emails you a secure Stripe checkout link. Your washer can begin only after payment is confirmed.</Text>
          <Link href="/book" asChild><Pressable style={styles.button}><Text style={styles.buttonText}>Start a booking</Text></Pressable></Link>
        </View>
      ) : (
        <View style={styles.list}>
          {orders.map((order) => (
            <View key={order.id} style={styles.card}>
              <View style={styles.orderTop}>
                <Text style={styles.cardTitle}>Order #{order.order_number ?? "—"}</Text>
                <Text style={styles.status}>{order.status === "pending_payment" ? "Awaiting washer claim / Stripe checkout" : order.status.replace(/_/g, " ")}</Text>
              </View>
              <Text style={styles.body}>{new Date(order.created_at).toLocaleString()}</Text>
              <Text style={styles.amount}>{money(order.total_cents)}</Text>
            </View>
          ))}
        </View>
      )}
      <Pressable onPress={() => void loadOrders()} style={styles.secondary}><Text style={styles.secondaryText}>Refresh orders</Text></Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 24, paddingTop: 28, paddingBottom: 48, gap: 15, backgroundColor: "#F7F8FA", flexGrow: 1 },
  kicker: { color: "#2878C8", fontSize: 11, fontWeight: "800", letterSpacing: 1.3 },
  title: { color: "#142A43", fontSize: 28, fontWeight: "800" },
  body: { color: "#536476", fontSize: 14, lineHeight: 21 },
  center: { alignItems: "center", padding: 34, gap: 12 },
  list: { gap: 12 },
  card: { backgroundColor: "#FFFFFF", borderRadius: 16, padding: 18, borderWidth: 1, borderColor: "#E8EDF2", gap: 9 },
  cardTitle: { color: "#142A43", fontSize: 16, fontWeight: "800" },
  orderTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  status: { color: "#24634B", fontSize: 11, fontWeight: "800", textTransform: "capitalize", flexShrink: 1, textAlign: "right" },
  amount: { color: "#142A43", fontSize: 20, fontWeight: "800" },
  button: { backgroundColor: "#142A43", borderRadius: 11, paddingVertical: 14, alignItems: "center", marginTop: 6 },
  buttonText: { color: "#FFFFFF", fontSize: 13, fontWeight: "800" },
  secondary: { borderWidth: 1, borderColor: "#DCE4EB", paddingVertical: 12, borderRadius: 11, alignItems: "center" },
  secondaryText: { color: "#2878C8", fontSize: 13, fontWeight: "800" },
  error: { color: "#A12C25", fontSize: 13 },
});
