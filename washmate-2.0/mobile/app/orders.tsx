import { StyleSheet, Text, View } from "react-native";

export default function OrdersPreviewScreen() {
  return (
    <View style={styles.page}>
      <Text style={styles.title}>Your orders</Text>
      <Text style={styles.body}>When order submission and status updates are ready, your active and past WashMate orders will appear here.</Text>
      <View style={styles.empty}><Text style={styles.emptyTitle}>No test orders yet</Text><Text style={styles.body}>No orders have been created from this app preview.</Text></View>
    </View>
  );
}
const styles = StyleSheet.create({
  page: { flex: 1, padding: 24, gap: 16, backgroundColor: "#F7F8FA" },
  title: { color: "#142A43", fontSize: 27, fontWeight: "800" },
  body: { color: "#536476", fontSize: 15, lineHeight: 23 },
  empty: { backgroundColor: "#FFFFFF", borderRadius: 16, padding: 20, borderWidth: 1, borderColor: "#E8EDF2", gap: 7, marginTop: 8 },
  emptyTitle: { color: "#142A43", fontSize: 16, fontWeight: "800" },
});
