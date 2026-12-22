import Stripe from "stripe";

async function getCredentials(): Promise<{ publishableKey: string; secretKey: string }> {
  const secretKey = process.env["STRIPE_SECRET_KEY"];
  const publishableKey = process.env["STRIPE_PUBLISHABLE_KEY"];

  // WashMate is no longer dependent on the Replit connector proxy. Require
  // both deployment secrets explicitly so a partially configured Vercel
  // environment fails with an actionable message instead of trying a retired
  // Replit-only credential path.
  if (!secretKey || !publishableKey) {
    throw new Error(
      "Stripe is not configured. Set STRIPE_SECRET_KEY and STRIPE_PUBLISHABLE_KEY in the deployment environment.",
    );
  }

  return { publishableKey, secretKey };
}

// Create a fresh client from the deployment's environment credentials.
export async function getUncachableStripeClient(): Promise<Stripe> {
  const { secretKey } = await getCredentials();
  return new Stripe(secretKey, {
    apiVersion: "2025-11-17.clover",
  });
}

export async function getStripePublishableKey(): Promise<string> {
  const { publishableKey } = await getCredentials();
  return publishableKey;
}

// Dedicated sandbox-only client. It never reads production credentials unless
// they are explicitly test-mode keys, preventing a test flow from charging live.
export async function getSandboxStripeClient(): Promise<Stripe> {
  const secretKey = process.env["STRIPE_TEST_SECRET_KEY"] ?? process.env["STRIPE_SECRET_KEY"];
  if (!secretKey || !secretKey.startsWith("sk_test_")) {
    throw new Error("Stripe test-mode secret key is not configured");
  }
  return new Stripe(secretKey, { apiVersion: "2025-11-17.clover" });
}
