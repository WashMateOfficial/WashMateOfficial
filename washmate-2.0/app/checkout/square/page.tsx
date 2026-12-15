import SquareMobileCheckout from "@/components/SquareMobileCheckout";

export default async function SquareCheckoutPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : "";
  return <SquareMobileCheckout token={token} />;
}
