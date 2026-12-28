import { useEffect, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Link } from "expo-router";
import type { User } from "@supabase/supabase-js";
import { supabase, isSupabaseConfigured } from "../lib/supabase";
import { posthog } from "../lib/posthog";

const API_BASE_URL = (process.env.EXPO_PUBLIC_WASHMATE_API_URL?.trim() || "https://washmate-2-0-preview-tpt9.onrender.com").replace(/\/+$/, "");
const WEIGHT_PER_BAG: Record<string, number> = { light: 11, typical: 13.5, heavy: 15.5 };
function money(cents: number) { return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100); }

function getTomorrowLocalDate() {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

function Field(props: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  keyboardType?: "default" | "email-address" | "phone-pad" | "number-pad";
  autoCapitalize?: "none" | "sentences" | "characters";
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{props.label}</Text>
      <TextInput
        style={styles.input}
        value={props.value}
        onChangeText={props.onChangeText}
        placeholder={props.placeholder}
        placeholderTextColor="#8A98A6"
        keyboardType={props.keyboardType}
        autoCapitalize={props.autoCapitalize ?? "sentences"}
        autoCorrect={false}
      />
    </View>
  );
}

export default function BookingScreen() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [serviceType, setServiceType] = useState<"wash-fold" | "mixed">("wash-fold");
  const [bagCount, setBagCount] = useState("1");
  const [bagFill, setBagFill] = useState<"light" | "typical" | "heavy">("typical");
  const [address, setAddress] = useState("");
  const [unit, setUnit] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("MO");
  const [zip, setZip] = useState("");
  const [pickupNotes, setPickupNotes] = useState("");
  const [pickupDate, setPickupDate] = useState(getTomorrowLocalDate);
  const [pickupWindowStart, setPickupWindowStart] = useState("08:00");
  const [fulfillmentDelayAccepted, setFulfillmentDelayAccepted] = useState(false);
  const [laundryNotes, setLaundryNotes] = useState("");
  const [includesBedding, setIncludesBedding] = useState(false);
  const [includesComforter, setIncludesComforter] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [submittedOrderNumber, setSubmittedOrderNumber] = useState<string | null>(null);
  const [submittedAmountCents, setSubmittedAmountCents] = useState<number | null>(null);
  const [policyConsentEnabled, setPolicyConsentEnabled] = useState(false);
  const [policyConsentAccepted, setPolicyConsentAccepted] = useState(false);
  const [policyConsentAlreadyAccepted, setPolicyConsentAlreadyAccepted] = useState(false);
  const [policyConsentLoading, setPolicyConsentLoading] = useState(false);

  useEffect(() => {
    const client = supabase;
    if (!client) {
      setAuthLoading(false);
      return;
    }
    let active = true;
    const syncSession = async (nextUser: User | null) => {
      if (!active) return;
      setUser(nextUser);
      if (nextUser) {
        const parts = String(nextUser.user_metadata?.full_name ?? "").trim().split(/\s+/);
        setFirstName((value) => value || parts[0] || "");
        setLastName((value) => value || parts.slice(1).join(" "));
        setEmail((value) => value || nextUser.email || "");
        const { data } = await client.from("profiles").select("phone").eq("id", nextUser.id).maybeSingle();
        if (active && data?.phone) setPhone((value) => value || data.phone);
      }
      setAuthLoading(false);
    };
    void client.auth.getSession().then(({ data }) => syncSession(data.session?.user ?? null));
    const { data: listener } = client.auth.onAuthStateChange((_event, session) => {
      void syncSession(session?.user ?? null);
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!user || !supabase) return;
    let active = true;
    setPolicyConsentLoading(true);
    void (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) throw new Error("Sign-in session unavailable.");
        const response = await fetch(API_BASE_URL + "/api/policy-consent", {
          headers: { Authorization: "Bearer " + session.access_token },
          cache: "no-store",
        });
        if (response.status === 401) {
          if (active) {
            setPolicyConsentEnabled(false);
            setPolicyConsentAccepted(false);
            setPolicyConsentAlreadyAccepted(false);
          }
          return;
        }
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Unable to verify policy acceptance.");
        if (active) {
          const accepted = result.accepted === true;
          setPolicyConsentEnabled(result.enabled === true);
          setPolicyConsentAccepted(accepted);
          setPolicyConsentAlreadyAccepted(accepted);
        }
      } catch {
        if (active) {
          setPolicyConsentEnabled(true);
          setPolicyConsentAccepted(false);
          setPolicyConsentAlreadyAccepted(false);
        }
      } finally {
        if (active) setPolicyConsentLoading(false);
      }
    })();
    return () => { active = false; };
  }, [user]);

  const bags = Math.max(0, Math.min(20, Number(bagCount) || 0));
  const estimatedWeight = bags * WEIGHT_PER_BAG[bagFill];
  const laundryCents = bags === 1 ? 2500 : bags === 2 ? 3500 : bags === 3 ? 4500 : 0;

  async function startCheckout() {
    setError("");
    setMessage("");
    if (!supabase || !user) {
      setError("Sign in to your WashMate customer account before booking.");
      return;
    }
    if (!firstName.trim() || !lastName.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || !phone.trim()) {
      setError("Enter your first name, last name, valid email, and phone number.");
      return;
    }
    if (!address.trim() || !city.trim() || !["MO", "KS"].includes(state.trim().toUpperCase()) || !/^\d{5}$/.test(zip.trim())) {
      setError("Enter a complete pickup address with a Missouri or Kansas state code and 5-digit ZIP code.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(pickupDate)) {
      setError("Choose a pickup date in YYYY-MM-DD format.");
      return;
    }
    const selectedDate = new Date(pickupDate + "T12:00:00");
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const lastDay = new Date(today);
    lastDay.setDate(lastDay.getDate() + 7);
    if (!Number.isFinite(selectedDate.getTime()) || selectedDate <= today || selectedDate > lastDay) {
      setError("Choose a pickup date within the next 7 days.");
      return;
    }
    if (policyConsentLoading) {
      setError("Please wait while WashMate verifies your policy acceptance, then try again.");
      return;
    }
    if (policyConsentEnabled && !policyConsentAccepted) {
      setError("Review and agree to the WashMate Terms of Service, Privacy Policy, and Refund & Cancellation Policy before submitting your booking.");
      return;
    }
    if (!fulfillmentDelayAccepted) {
      setError("Please acknowledge the launch-period fulfillment notice before submitting your booking.");
      return;
    }
    if (includesBedding || includesComforter) {
      setError("Bedding, bulky items, and comforters need a custom quote. Please contact WashMate before booking.");
      return;
    }

    if (!Number.isInteger(Number(bagCount)) || bags < 1 || bags > 3) {
      setError("Choose between 1 and 3 bags. Orders of 4 or more bags need a custom quote.");
      return;
    }

    setBusy(true);
    posthog?.capture("booking_submission_attempted", { platform: "mobile", service_type: serviceType });
    try {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!session?.access_token) throw new Error("Your sign-in session expired. Sign in again and retry.");
      const response = await fetch(API_BASE_URL + "/api/checkout/create", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + session.access_token,
        },
        body: JSON.stringify({
          platform: "mobile",
          pickupDate,
          pickupWindowStart,
          fulfillmentDelayAccepted,
          policyConsentAccepted,
          serviceType,
          bagCount: bags,
          bagFill,
          contact: { firstName, lastName, email, phone },
          pickup: { address, unit, city, state: state.trim().toUpperCase(), zip },
          pickupNotes,
          laundryNotes,
          includesBedding,
          includesComforter,
        }),
      });
      const result = await response.json();
      if (response.status === 401) throw new Error("Your sign-in session expired. Open Account, sign in again, and retry.");
      if (!response.ok) throw new Error(result.error || "Your booking request could not be submitted.");
      if (result.awaitingWasherClaim !== true || typeof result.orderId !== "string") {
        throw new Error(result.error || "WashMate did not return a valid booking confirmation.");
      }
      setSubmittedOrderNumber(String(result.orderNumber ?? result.orderId));
      setSubmittedAmountCents(Number(result.amountCents ?? 0));
      setMessage(String(result.message ?? "Your request was submitted. WashMate will email you a secure Stripe checkout link after a washer claims it."));
      posthog?.capture("booking_submitted", { platform: "mobile", payment_provider: "stripe" });
    } catch (caught) {
      posthog?.capture("booking_submission_failed", { platform: "mobile", failure_code: "booking_request_failed" });
      setError(caught instanceof Error ? caught.message : "We could not submit your booking. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!isSupabaseConfigured) {
    return (
      <View style={styles.centerPage}>
        <Text style={styles.title}>Booking connection not configured</Text>
        <Text style={styles.body}>This app needs the WashMate Supabase URL and public publishable key before customer bookings can be submitted. A service-role key must never be placed in the mobile app.</Text>
      </View>
    );
  }
  if (authLoading) {
    return <View style={styles.centerPage}><ActivityIndicator color="#2878C8" /><Text style={styles.body}>Checking your WashMate account…</Text></View>;
  }
  if (!user) {
    return (
      <View style={styles.centerPage}>
        <Text style={styles.kicker}>WASHMATE CUSTOMER BOOKING</Text>
        <Text style={styles.title}>Sign in to book a pickup.</Text>
        <Text style={styles.body}>Your booking is attached to your customer account so you can track washer claim and Stripe payment status.</Text>
        <Link href="/account" asChild><Pressable style={styles.primaryButton}><Text style={styles.primaryButtonText}>Sign in or create account</Text></Pressable></Link>
      </View>
    );
  }

  if (submittedOrderNumber) {
    return (
      <View style={styles.centerPage}>
        <Text style={styles.kicker}>REQUEST SUBMITTED</Text>
        <Text style={styles.title}>Your pickup request is in the WashMate queue.</Text>
        <Text style={styles.cardTitle}>Order #{submittedOrderNumber}</Text>
        {submittedAmountCents != null ? <Text style={styles.amount}>Estimated total: {money(submittedAmountCents)}</Text> : null}
        <Text style={styles.body}>No charge has been made yet. After a washer claims your request, WashMate will email you a secure Stripe checkout link. You can also open Stripe checkout from your order history. Your order is confirmed after you complete payment.</Text>
        <Link href="/orders" asChild><Pressable style={styles.primaryButton}><Text style={styles.primaryButtonText}>View my orders</Text></Pressable></Link>
        <Pressable onPress={() => { setSubmittedOrderNumber(null); setSubmittedAmountCents(null); setMessage(""); setError(""); }} style={styles.secondaryButton}>
          <Text style={styles.secondaryButtonText}>Start another booking</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <Text style={styles.kicker}>WASHMATE CUSTOMER BOOKING</Text>
        <Text style={styles.title}>Schedule a laundry pickup.</Text>
        <Text style={styles.body}>Enter your contact and pickup details. WashMate checks the Kansas City service area and calculates the checkout amount on the server.</Text>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Contact details</Text>
          <Field label="FIRST NAME" value={firstName} onChangeText={setFirstName} placeholder="First name" />
          <Field label="LAST NAME" value={lastName} onChangeText={setLastName} placeholder="Last name" />
          <Field label="EMAIL" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" />
          <Field label="PHONE" value={phone} onChangeText={setPhone} placeholder="Phone number" keyboardType="phone-pad" />
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Pickup address</Text>
          <Field label="STREET ADDRESS" value={address} onChangeText={setAddress} placeholder="Street address" />
          <Field label="APARTMENT / UNIT" value={unit} onChangeText={setUnit} placeholder="Optional" />
          <Field label="CITY" value={city} onChangeText={setCity} placeholder="City" />
          <Field label="STATE (MO OR KS)" value={state} onChangeText={setState} placeholder="MO or KS" autoCapitalize="characters" />
          <Field label="ZIP CODE" value={zip} onChangeText={(value) => setZip(value.replace(/\D/g, "").slice(0, 5))} placeholder="5 digits" keyboardType="number-pad" autoCapitalize="none" />
          <Field label="PICKUP NOTES" value={pickupNotes} onChangeText={setPickupNotes} placeholder="Gate code or pickup instructions (optional)" />
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Pickup schedule</Text>
          <Field label="PICKUP DATE (NEXT 7 DAYS)" value={pickupDate} onChangeText={setPickupDate} placeholder="YYYY-MM-DD" autoCapitalize="none" />
          <Text style={styles.label}>TWO-HOUR PICKUP WINDOW</Text>
          <View style={styles.optionRow}>
            {([{ value: "08:00", label: "8–10 AM" }, { value: "10:00", label: "10 AM–12 PM" }, { value: "12:00", label: "12–2 PM" }, { value: "14:00", label: "2–4 PM" }, { value: "16:00", label: "4–6 PM" }] as const).map((option) => (
              <Pressable key={option.value} onPress={() => setPickupWindowStart(option.value)} style={[styles.option, pickupWindowStart === option.value && styles.optionSelected]}>
                <Text style={[styles.optionText, pickupWindowStart === option.value && styles.optionTextSelected]}>{option.label}</Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.checkRow}>
            <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: fulfillmentDelayAccepted }} onPress={() => setFulfillmentDelayAccepted((value) => !value)} style={[styles.check, fulfillmentDelayAccepted && styles.checkActive]}><Text style={styles.checkText}>{fulfillmentDelayAccepted ? "✓" : ""}</Text></Pressable>
            <Text style={styles.body}>I understand the launch-period fulfillment notice and the stated completion window of up to 14 calendar days after payment confirmation.</Text>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Laundry estimate</Text>
          <Text style={styles.label}>SERVICE TYPE</Text>
          <View style={styles.optionRow}>
            {([{ value: "wash-fold", label: "Wash & fold" }, { value: "mixed", label: "Mixed load" }] as const).map((option) => (
              <Pressable key={option.value} onPress={() => setServiceType(option.value)} style={[styles.option, serviceType === option.value && styles.optionSelected]}>
                <Text style={[styles.optionText, serviceType === option.value && styles.optionTextSelected]}>{option.label}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.label}>BAG FILL LEVEL</Text>
          <View style={styles.optionRow}>
            {([{ value: "light", label: "Light" }, { value: "typical", label: "Typical" }, { value: "heavy", label: "Heavy" }] as const).map((option) => (
              <Pressable key={option.value} onPress={() => setBagFill(option.value)} style={[styles.option, bagFill === option.value && styles.optionSelected]}>
                <Text style={[styles.optionText, bagFill === option.value && styles.optionTextSelected]}>{option.label}</Text>
              </Pressable>
            ))}
          </View>
          <Field label="NUMBER OF BAGS (1–3)" value={bagCount} onChangeText={(value) => setBagCount(value.replace(/\D/g, "").slice(0, 2))} placeholder="1" keyboardType="number-pad" autoCapitalize="none" />
          <View style={styles.checkRow}>
            <Pressable onPress={() => setIncludesBedding((value) => !value)} style={[styles.check, includesBedding && styles.checkActive]}><Text style={styles.checkText}>{includesBedding ? "✓" : ""}</Text></Pressable>
            <Text style={styles.body}>Includes bedding or large blankets</Text>
          </View>
          <View style={styles.checkRow}>
            <Pressable onPress={() => setIncludesComforter((value) => !value)} style={[styles.check, includesComforter && styles.checkActive]}><Text style={styles.checkText}>{includesComforter ? "✓" : ""}</Text></Pressable>
            <Text style={styles.body}>Includes one or more comforters</Text>
          </View>
          <Field label="LAUNDRY NOTES" value={laundryNotes} onChangeText={setLaundryNotes} placeholder="Laundry preferences (optional)" />
          <View style={styles.estimate}>
            <Text style={styles.estimateLabel}>ESTIMATED DRY WEIGHT</Text>
            <Text style={styles.estimateValue}>{estimatedWeight.toFixed(1)} lb</Text>
            <Text style={styles.estimateLabel}>SERVICE SUBTOTAL</Text>
            <Text style={styles.estimateValue}>{money(laundryCents)}</Text>
            <Text style={styles.estimateLabel}>DISTANCE FEE (PASSED THROUGH TO WASHER)</Text>
            <Text style={styles.estimateValue}>{money(599)}</Text>
            <Text style={styles.estimateLabel}>ESTIMATED TOTAL</Text>
            <Text style={styles.estimateValue}>{money(laundryCents + 599)} + applicable tax</Text>
            <Text style={styles.helper}>Service pricing: 1 bag $25, 2 bags $35, or 3 bags $45. The final amount is confirmed in Stripe after a washer claims your request.</Text>
          </View>
        </View>

        {policyConsentEnabled && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>WashMate policies</Text>
            <Text style={styles.helper}>Review the policies before submitting your order.</Text>
            <Text style={styles.policyLink} onPress={() => void Linking.openURL(API_BASE_URL + "/policies/terms")}>Terms of Service ↗</Text>
            <Text style={styles.policyLink} onPress={() => void Linking.openURL(API_BASE_URL + "/policies/privacy")}>Privacy Policy ↗</Text>
            <Text style={styles.policyLink} onPress={() => void Linking.openURL(API_BASE_URL + "/policies/refunds")}>Refund & Cancellation Policy ↗</Text>
            {policyConsentAlreadyAccepted ? (
              <Text style={styles.success}>Your account has already accepted the current versions of these policies.</Text>
            ) : (
              <View style={styles.checkRow}>
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: policyConsentAccepted }}
                  onPress={() => setPolicyConsentAccepted((value) => !value)}
                  style={[styles.check, policyConsentAccepted && styles.checkActive]}
                >
                  <Text style={styles.checkText}>{policyConsentAccepted ? "✓" : ""}</Text>
                </Pressable>
                <Text style={styles.body}>I have reviewed and agree to the WashMate Terms of Service, Privacy Policy, and Refund & Cancellation Policy.</Text>
              </View>
            )}
          </View>
        )}
        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        {!!message && <Text accessibilityRole="summary" style={styles.success}>{message}</Text>}
        <Pressable onPress={() => void startCheckout()} disabled={busy || policyConsentLoading || (policyConsentEnabled && !policyConsentAccepted)} style={[styles.primaryButton, (busy || policyConsentLoading || (policyConsentEnabled && !policyConsentAccepted)) && styles.disabled]}>
          {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryButtonText}>Submit booking request</Text>}
        </Pressable>
        <Text style={styles.helper}>You are not charged when you submit this request. After a washer claims it, WashMate emails a secure Stripe checkout link. Your card details are entered only on Stripe.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  centerPage: { flex: 1, padding: 28, justifyContent: "center", gap: 14, backgroundColor: "#F7F8FA" },
  page: { padding: 22, paddingTop: 28, paddingBottom: 54, gap: 15, backgroundColor: "#F7F8FA" },
  kicker: { color: "#2878C8", fontSize: 11, fontWeight: "800", letterSpacing: 1.3 },
  title: { color: "#142A43", fontSize: 28, lineHeight: 34, fontWeight: "800" },
  body: { color: "#536476", fontSize: 14, lineHeight: 21, flexShrink: 1 },
  card: { backgroundColor: "#FFFFFF", borderRadius: 17, borderWidth: 1, borderColor: "#E8EDF2", padding: 17, gap: 13 },
  sectionTitle: { color: "#142A43", fontSize: 17, fontWeight: "800" },
  field: { gap: 6 },
  label: { color: "#536476", fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  input: { borderWidth: 1, borderColor: "#DCE4EB", borderRadius: 11, paddingHorizontal: 13, paddingVertical: 12, color: "#142A43", fontSize: 15, backgroundColor: "#FFFFFF" },
  optionRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  option: { flexGrow: 1, flexBasis: "30%", minWidth: 88, borderWidth: 1, borderColor: "#DCE4EB", borderRadius: 10, paddingVertical: 12, paddingHorizontal: 8, alignItems: "center" },
  optionSelected: { borderColor: "#2878C8", backgroundColor: "#E8F2FC" },
  optionText: { color: "#536476", fontSize: 12, fontWeight: "700" },
  optionTextSelected: { color: "#142A43" },
  checkRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  check: { width: 22, height: 22, borderWidth: 1, borderColor: "#9AA9B8", borderRadius: 6, alignItems: "center", justifyContent: "center" },
  checkActive: { backgroundColor: "#2878C8", borderColor: "#2878C8" },
  checkText: { color: "#FFFFFF", fontWeight: "900" },
  estimate: { backgroundColor: "#F0F6FB", borderRadius: 12, padding: 15, gap: 6 },
  estimateLabel: { color: "#536476", fontSize: 10, fontWeight: "800", letterSpacing: 0.7 },
  estimateValue: { color: "#142A43", fontSize: 18, fontWeight: "800" },
  helper: { color: "#718091", fontSize: 11, lineHeight: 17 },
  primaryButton: { backgroundColor: "#142A43", paddingVertical: 15, paddingHorizontal: 16, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  primaryButtonText: { color: "#FFFFFF", fontSize: 14, fontWeight: "800", textAlign: "center" },
  disabled: { opacity: 0.55 },
  error: { color: "#A12C25", fontSize: 13, lineHeight: 19 },
  success: { color: "#24634B", fontSize: 13, lineHeight: 19 },
  policyLink: { color: "#2878C8", fontSize: 13, fontWeight: "700", textDecorationLine: "underline" },
  amount: { color: "#142A43", fontSize: 20, fontWeight: "800" },
  cardTitle: { color: "#142A43", fontSize: 17, fontWeight: "800" },
  secondaryButton: { borderWidth: 1, borderColor: "#DCE4EB", paddingVertical: 13, borderRadius: 11, alignItems: "center" },
  secondaryButtonText: { color: "#2878C8", fontSize: 13, fontWeight: "800" },
});