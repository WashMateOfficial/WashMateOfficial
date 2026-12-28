import StripeCheckout from "@/components/StripeCheckout";

export default async function StripeCheckoutPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : "";
  return <StripeCheckout token={token} />;
}
