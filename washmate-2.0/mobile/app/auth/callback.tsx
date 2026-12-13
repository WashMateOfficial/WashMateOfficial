import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import * as Linking from "expo-linking";
import { useRouter } from "expo-router";
import { supabase } from "../../lib/supabase";

export default function AuthCallbackScreen() {
  const router = useRouter();
  const url = Linking.useURL();
  const [message, setMessage] = useState("Confirming your email…");

  useEffect(() => {
    let active = true;
    async function completeConfirmation() {
      if (!url || !supabase) {
        if (!supabase && active) setMessage("The WashMate connection is not configured on this build.");
        return;
      }
      try {
        const parsed = Linking.parse(url);
        const params = parsed.queryParams ?? {};
        const code = typeof params.code === "string" ? params.code : null;
        const tokenHash = typeof params.token_hash === "string" ? params.token_hash : null;
        const rawType = typeof params.type === "string" ? params.type : "signup";
        if (code) {
          const { error } = await supabase.auth.exchangeCodeForSession(code);
          if (error) throw error;
        } else if (tokenHash && ["signup", "email", "recovery", "invite", "magiclink", "email_change"].includes(rawType)) {
          const { error } = await supabase.auth.verifyOtp({
            token_hash: tokenHash,
            type: rawType as "signup" | "email" | "recovery" | "invite" | "magiclink" | "email_change",
          });
          if (error) throw error;
        } else {
          throw new Error("The confirmation link is incomplete or has expired. Request a new confirmation email and try again.");
        }
        if (active) {
          setMessage("Email confirmed. Opening your WashMate account…");
          router.replace("/account");
        }
      } catch (caught) {
        if (active) setMessage(caught instanceof Error ? caught.message : "We couldn't confirm this email. Please request a new link.");
      }
    }
    void completeConfirmation();
    return () => { active = false; };
  }, [url, router]);

  return (
    <View style={styles.page}>
      <ActivityIndicator color="#2878C8" />
      <Text style={styles.title}>WashMate account</Text>
      <Text style={styles.message}>{message}</Text>
    </View>
  );
}
const styles = StyleSheet.create({
  page: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28, gap: 14, backgroundColor: "#F7F8FA" },
  title: { color: "#142A43", fontSize: 22, fontWeight: "800" },
  message: { color: "#536476", fontSize: 14, lineHeight: 21, textAlign: "center" },
});
