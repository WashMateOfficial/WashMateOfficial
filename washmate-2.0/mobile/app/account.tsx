import { useEffect, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { posthog } from "../lib/posthog";
import { supabase, isSupabaseConfigured } from "../lib/supabase";

type Profile = { full_name: string | null; role: string | null };

export default function AccountScreen() {
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const client = supabase;
    if (!client) {
      setLoading(false);
      return;
    }
    let mounted = true;
    const loadProfile = async (userId: string) => {
      const { data } = await client.from("profiles").select("full_name, role").eq("id", userId).maybeSingle();
      if (mounted) setProfile(data as Profile | null);
    };
    void client.auth.getSession().then(async ({ data }) => {
      if (!mounted) return;
      const user = data.session?.user;
      setUserEmail(user?.email ?? null);
      if (user) {
        posthog?.identify(user.id);
        await loadProfile(user.id);
      }
      if (mounted) setLoading(false);
    });
    const { data: listener } = client.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      const user = session?.user;
      setUserEmail(user?.email ?? null);
      if (user) {
        posthog?.identify(user.id);
        if (event === "SIGNED_IN") posthog?.capture("auth_signed_in", { method: "email" });
        void loadProfile(user.id);
      } else {
        setProfile(null);
        if (event === "SIGNED_OUT") {
          posthog?.capture("auth_signed_out", { method: "email" });
          posthog?.reset();
        }
      }
    });
    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  async function submit() {
    if (!supabase) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (mode === "signup") {
        if (name.trim().length < 2) throw new Error("Enter your full name.");
        if (password.length < 8) throw new Error("Use a password with at least 8 characters.");
        const { data, error: authError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { full_name: name.trim() },
            emailRedirectTo: "washmate://auth/callback",
          },
        });
        if (authError) throw authError;
        posthog?.capture("customer_signup_submitted", { method: "email" });
        if (data.session) {
          posthog?.capture("customer_signup_completed", { method: "email" });
          setMessage("Your WashMate account is ready.");
        } else {
          posthog?.capture("customer_signup_confirmation_required", { method: "email" });
          setMessage("Account request received. Check your email and open the confirmation link on this device to finish setup.");
        }
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (authError) throw authError;
        setMessage("You are signed in.");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "We couldn't complete that request. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (!supabase) return;
    setBusy(true);
    setError("");
    const { error: authError } = await supabase.auth.signOut();
    if (authError) setError(authError.message);
    else setMessage("You have been signed out.");
    setBusy(false);
  }

  if (loading) {
    return <View style={styles.center}><ActivityIndicator color="#2878C8" /><Text style={styles.body}>Loading your account…</Text></View>;
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <Text style={styles.kicker}>WASHMATE CUSTOMER ACCOUNT</Text>
        <Text style={styles.title}>{userEmail ? "You're signed in." : "Welcome to WashMate."}</Text>
        <Text style={styles.body}>{userEmail ? "Your customer account is connected to WashMate." : "Sign in or create an account to keep your WashMate details together."}</Text>

        {!isSupabaseConfigured ? (
          <View style={styles.warning}>
            <Text style={styles.warningTitle}>Connection setup required</Text>
            <Text style={styles.body}>Add the existing WashMate Supabase URL and a publishable key to your local mobile environment. Never add a service-role key to the app.</Text>
          </View>
        ) : userEmail ? (
          <View style={styles.card}>
            <Text style={styles.label}>SIGNED IN AS</Text>
            <Text style={styles.email}>{userEmail}</Text>
            <Text style={styles.body}>Name: {profile?.full_name || "Customer"}</Text>
            <Text style={styles.body}>Account type: {profile?.role || "customer"}</Text>
            <Pressable style={[styles.secondaryButton, busy && styles.disabled]} disabled={busy} onPress={() => void signOut()}>
              <Text style={styles.secondaryButtonText}>{busy ? "Please wait…" : "Sign out"}</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.card}>
            <View style={styles.tabs}>
              <Pressable onPress={() => { setMode("signin"); setError(""); setMessage(""); }} style={[styles.tab, mode === "signin" && styles.activeTab]}><Text style={[styles.tabText, mode === "signin" && styles.activeTabText]}>Sign in</Text></Pressable>
              <Pressable onPress={() => { setMode("signup"); setError(""); setMessage(""); }} style={[styles.tab, mode === "signup" && styles.activeTab]}><Text style={[styles.tabText, mode === "signup" && styles.activeTabText]}>Create account</Text></Pressable>
            </View>
            {mode === "signup" && <Field label="FULL NAME" value={name} onChangeText={setName} placeholder="Your full name" autoComplete="name" />}
            <Field label="EMAIL ADDRESS" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
            <Field label="PASSWORD" value={password} onChangeText={setPassword} placeholder="At least 8 characters" secureTextEntry autoCapitalize="none" />
            <Pressable style={[styles.primaryButton, busy && styles.disabled]} disabled={busy || !isSupabaseConfigured} onPress={() => void submit()}>
              <Text style={styles.primaryButtonText}>{busy ? "Please wait…" : mode === "signup" ? "Create my account" : "Sign in"}</Text>
            </Pressable>
            <Text style={styles.helper}>New accounts receive customer access only. Provider and administrator roles are assigned through the approved review process.</Text>
          </View>
        )}

        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        {!!message && <Text accessibilityRole="summary" style={styles.success}>{message}</Text>}
        <Pressable onPress={() => router.replace("/")} style={styles.back}><Text style={styles.backText}>← Back to WashMate</Text></Pressable>
        <Text style={styles.footer}>WashMate customer access · Bookings and payments use the secure server checkout flow.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field(props: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  secureTextEntry?: boolean;
  keyboardType?: "default" | "email-address";
  autoCapitalize?: "none" | "sentences";
  autoComplete?: "name" | "email";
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
        secureTextEntry={props.secureTextEntry}
        keyboardType={props.keyboardType}
        autoCapitalize={props.autoCapitalize ?? "sentences"}
        autoComplete={props.autoComplete}
        autoCorrect={false}
        textContentType={props.label === "PASSWORD" ? "newPassword" : props.label === "EMAIL ADDRESS" ? "emailAddress" : "name"}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, backgroundColor: "#F7F8FA" },
  page: { padding: 24, paddingTop: 28, paddingBottom: 48, gap: 15, backgroundColor: "#F7F8FA", flexGrow: 1 },
  kicker: { color: "#2878C8", fontSize: 11, fontWeight: "800", letterSpacing: 1.3 },
  title: { color: "#142A43", fontSize: 29, lineHeight: 35, fontWeight: "800" },
  body: { color: "#536476", fontSize: 14, lineHeight: 21 },
  card: { backgroundColor: "#FFFFFF", borderRadius: 18, borderWidth: 1, borderColor: "#E8EDF2", padding: 18, gap: 15, marginTop: 5 },
  tabs: { flexDirection: "row", backgroundColor: "#F0F3F6", borderRadius: 12, padding: 4 },
  tab: { flex: 1, alignItems: "center", paddingVertical: 11, borderRadius: 9 },
  activeTab: { backgroundColor: "#142A43" },
  tabText: { color: "#536476", fontSize: 13, fontWeight: "700" },
  activeTabText: { color: "#FFFFFF" },
  field: { gap: 7 },
  label: { color: "#536476", fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  email: { color: "#142A43", fontSize: 16, fontWeight: "700" },
  input: { borderWidth: 1, borderColor: "#DCE4EB", borderRadius: 11, paddingHorizontal: 13, paddingVertical: 13, color: "#142A43", fontSize: 15, backgroundColor: "#FFFFFF" },
  primaryButton: { backgroundColor: "#142A43", paddingVertical: 15, borderRadius: 12, alignItems: "center", marginTop: 3 },
  primaryButtonText: { color: "#FFFFFF", fontSize: 14, fontWeight: "800" },
  secondaryButton: { borderWidth: 1, borderColor: "#DCE4EB", paddingVertical: 13, borderRadius: 12, alignItems: "center", marginTop: 8 },
  secondaryButtonText: { color: "#142A43", fontSize: 14, fontWeight: "800" },
  disabled: { opacity: 0.55 },
  helper: { color: "#718091", fontSize: 11, lineHeight: 17 },
  warning: { backgroundColor: "#FFF8E8", borderRadius: 14, borderWidth: 1, borderColor: "#F1E0B5", padding: 16, gap: 7 },
  warningTitle: { color: "#77510B", fontWeight: "800", fontSize: 14 },
  error: { color: "#A12C25", fontSize: 13, lineHeight: 19 },
  success: { color: "#24634B", fontSize: 13, lineHeight: 19 },
  back: { paddingVertical: 8 },
  backText: { color: "#2878C8", fontWeight: "700", fontSize: 13 },
  footer: { color: "#8793A0", textAlign: "center", fontSize: 11, marginTop: "auto" },
});
