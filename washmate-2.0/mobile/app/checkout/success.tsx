import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { Link, useLocalSearchParams } from "expo-router";
import { supabase } from "../../lib/supabase";
import { posthog } from "../../lib/posthog";

const API_BASE_URL = (process.env.EXPO_PUBLIC_WASHMATE_API_URL?.trim() || "https://washmate-2-0-preview-tpt9.onrender.com").replace(/\/+$/, "");

type CheckoutStatus = {
  paymentStatus?: string;
  orderStatus?: string;
  orderNumber?: string | number | null;
  totalCents?: number | null;
  confirmed?: boolean;
  manualReview?: boolean;
  error?: string;
};

export default function CheckoutSuccessScreen() {
  const params = useLocalSearchParams<{ session_id?: string | string[]; order_id?: string | string[] }>();
  const sessionId = Array.isArray(params.session_id) ? params.session_id[0] : params.session_id;
  const orderId = Array.isArray(params.order_id) ? params.order_id[0] : params.order_id;
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<CheckoutStatus | null>(null);
  const [error, setError] = useState("");
  const capturedOrder = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    const verify = async () => {
      try {
        if (!sessionId && !orderId) throw new Error("The Stripe order reference was not included in the return link.");
        if (!supabase) throw new Error("WashMate account connection is not configured.");
        const { data: { session }, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.access_token) throw new Error("Sign in to the same WashMate account used to create this booking.");

        let lastStatus: CheckoutStatus | null = null;
        for (let attempt = 0; attempt < 8 && active; attempt += 1) {
          const statusUrl = orderId ? "/api/checkout/status?order_id=" + encodeURIComponent(orderId) : "/api/checkout/status?session_id=" + encodeURIComponent(sessionId ?? "");
          const response = await fetch(API_BASE_URL + statusUrl, {
            cache: "no-store",
            headers: { Authorization: "Bearer " + session.access_token },
          });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || "WashMate could not verify this payment.");
          lastStatus = data as CheckoutStatus;
          if (active) setStatus(lastStatus);
          if (lastStatus.confirmed) break;
          if (attempt < 7 && active) await new Promise((resolve) => setTimeout(resolve, 1500));
        }
        if (active && lastStatus?.confirmed && lastStatus.orderNumber != null && capturedOrder.current !== String(lastStatus.orderNumber)) {
          posthog?.capture("purchase", {
            transaction_id: String(lastStatus.orderNumber),
            value: Number(lastStatus.totalCents ?? 0) / 100,
            currency: "USD",
            platform: "mobile",
            payment_provider: "stripe",
            $insert_id: `washmate-purchase-${lastStatus.orderNumber}`,
          });
          capturedOrder.current = String(lastStatus.orderNumber);
        }
        if (active) setStatus(lastStatus);
      } catch (caught) {
        if (active) setError(caught instanceof Error ? caught.message : "We could not verify your checkout.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void verify();
    return () => { active = false; };
  }, [sessionId, orderId]);

  const confirmed = status?.confirmed === true;
  return (
    <View style={styles.page}>
      <Text style={styles.kicker}>WASHMATE SECURE CHECKOUT</Text>
      <Text style={styles.title}>{loading ? "Checking your payment…" : confirmed ? "Payment confirmed." : "Checkout update"}</Text>
      {loading && <ActivityIndicator color="#2878C8" />}
      {confirmed ? (
        <>
          <Text style={styles.body}>Stripe confirms your payment and WashMate has recorded your order.</Text>
          {!!status?.orderNumber && <Text style={styles.order}>Order #{status.orderNumber}</Text>}
        </>
      ) : (
        <Text style={styles.body}>{error || (status?.manualReview ? "Stripe reports a refund or an order status that needs review. Do not pay again; WashMate will follow up." : status?.paymentStatus === "paid" ? "Stripe has received your payment, but WashMate is still recording the order. Do not pay again. Refresh your orders shortly." : "We do not have a confirmed payment yet. Do not retry payment unless Stripe shows that the previous checkout was cancelled or unpaid.")}</Text>
      )}
      <Link href="/orders" asChild><Pressable style={styles.button}><Text style={styles.buttonText}>View my orders</Text></Pressable></Link>
      <Link href="/book" asChild><Pressable style={styles.secondary}><Text style={styles.secondaryText}>Back to booking</Text></Pressable></Link>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 28, justifyContent: "center", gap: 16, backgroundColor: "#F7F8FA" },
  kicker: { color: "#2878C8", fontSize: 11, fontWeight: "800", letterSpacing: 1.3 },
  title: { color: "#142A43", fontSize: 28, lineHeight: 34, fontWeight: "800" },
  body: { color: "#536476", fontSize: 14, lineHeight: 22 },
  order: { color: "#142A43", fontSize: 19, fontWeight: "800" },
  button: { backgroundColor: "#142A43", borderRadius: 12, paddingVertical: 15, alignItems: "center", marginTop: 8 },
  buttonText: { color: "#FFFFFF", fontWeight: "800", fontSize: 14 },
  secondary: { borderWidth: 1, borderColor: "#DCE4EB", borderRadius: 12, paddingVertical: 14, alignItems: "center" },
  secondaryText: { color: "#2878C8", fontWeight: "800", fontSize: 13 },
});
