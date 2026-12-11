import { StyleSheet, Text, View } from "react-native";

export default function AccountPreviewScreen() {
  return (
    <View style={styles.page}>
      <Text style={styles.title}>Your account</Text>
      <Text style={styles.body}>Secure sign-in, email confirmation, password recovery, and profile management will connect to the existing WashMate Supabase project after the mobile auth flow is verified.</Text>
      <View style={styles.notice}><Text style={styles.noticeTitle}>Authentication not connected yet</Text><Text style={styles.body}>No credentials are requested or stored by this preview screen.</Text></View>
    </View>
  );
}
const styles = StyleSheet.create({
  page: { flex: 1, padding: 24, gap: 16, backgroundColor: "#F7F8FA" },
  title: { color: "#142A43", fontSize: 27, fontWeight: "800" },
  body: { color: "#536476", fontSize: 15, lineHeight: 23 },
  notice: { backgroundColor: "#EAF3FB", borderRadius: 14, padding: 17, gap: 8 },
  noticeTitle: { color: "#174D7C", fontSize: 14, fontWeight: "800" },
});
