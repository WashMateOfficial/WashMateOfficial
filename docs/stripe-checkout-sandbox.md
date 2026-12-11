# WashMate Stripe Checkout — sandbox setup

This order Checkout integration is test-mode only and does not modify the existing $2.99 customer-unlock flow.

## Server configuration

- `STRIPE_TEST_SECRET_KEY`: Stripe test secret beginning with `sk_test_`. The Checkout client rejects keys not in test mode and never uses the Replit production connector.
- `STRIPE_TEST_WEBHOOK_SECRET`: signing secret for the test webhook.
- `WASHMATE_APP_URL`: trusted app origin for Checkout redirects. If absent, the API uses the first configured `REPLIT_DOMAINS` host.

Configure a Stripe test-mode webhook to POST to `/api/stripe/test-checkout-webhook` for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, and `checkout.session.expired`. Do not configure a live-mode endpoint for this route.

## Database schema

Drizzle adds `payment_status`, `stripe_checkout_session_id`, and `stripe_payment_intent_id` to `orders`. Existing orders default to paid for backward compatibility; new Checkout orders explicitly start unpaid.

Apply to the intended development/test database only with `pnpm --filter @workspace/db push`. Review the proposed schema changes before confirming. Do not run against production as part of sandbox work.

## Release rules

The browser redirect never marks an order paid. The signed test webhook checks order/customer/session metadata, Stripe paid status, USD currency, and the exact server-calculated total. An atomic update only changes unpaid orders, so duplicate delivery cannot notify twice. Washer listing and claim operations require paid status.

The existing customer-unlock endpoints and `customerUnlock.ts` are unchanged.
