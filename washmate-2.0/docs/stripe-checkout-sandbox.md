# WashMate Stripe sandbox checkout

This is the only supported online payment flow for the WashMate app.

## Flow

1. A signed-in customer submits a pickup request. The order and a Stripe payment reservation are created in Supabase. No charge is made yet.
2. The order is broadcast to approved washers. A washer must complete Stripe Connect Express onboarding and have the Stripe Transfers capability active before claiming.
3. The first eligible washer to claim the order wins. The claim RPC assigns that washer to the pending Stripe payment reservation.
4. WashMate creates a short-lived, hashed checkout token and emails the customer a link to `/checkout/stripe`.
5. The customer chooses an optional tip and is redirected to Stripe-hosted Checkout. The platform Stripe account is charged; the Checkout Session uses a transfer group but does not transfer funds at charge time.
6. A signed Stripe webhook verifies the completed Checkout Session, amount, PaymentIntent, and charge; it confirms the order and creates the washer earning ledger entry.
7. After the order is delivered and any refund/dispute holds are cleared, an administrator manually releases the approved washer earning as a Stripe Connect transfer. WashMate retains the 20% service share, the washer receives 80% plus separately disclosed distance compensation, and 100% of the optional tip goes to the washer. WashMate bears Stripe processing fees.

## Required sandbox environment

Configure these only on a non-production Render preview/staging service:

- `STRIPE_ENVIRONMENT=sandbox`
- `STRIPE_SECRET_KEY=sk_test_...`
- `STRIPE_WEBHOOK_SECRET=whsec_...` for `/api/stripe/webhook`.
- `STRIPE_CONNECT_WEBHOOK_SECRET=whsec_...` for the Accounts v2 thin-event endpoint `/api/stripe/connect-webhook`.
- `STRIPE_CONNECT_WEBHOOK_SECRET_PREVIOUS` is optional and should be used only during signing-secret rotation.
- `STRIPE_CONNECT_ENABLED=true` only after the platform owner has accepted the Stripe Connect sandbox loss/liability terms and Express onboarding is ready.
- `NEXT_PUBLIC_SITE_URL` set to the exact HTTPS preview origin.
- `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` is optional; WashMate uses Stripe-hosted Checkout and does not require Stripe.js.
- Existing Supabase service-role and Resend settings required by the app.

Never put secret values in source control or client-side environment variables. The Stripe client helper rejects non-sandbox keys.

## Stripe webhook

Register the preview webhook endpoint:

`https://<preview-host>/api/stripe/webhook`

Subscribe to at least:

- `checkout.session.completed`
- `checkout.session.expired`
- `checkout.session.async_payment_succeeded`
- `checkout.session.async_payment_failed`
- `payment_intent.succeeded`
- `charge.refunded`
- `refund.updated`
- `charge.dispute.created`
- `charge.dispute.closed`
- `transfer.reversed`
- `transfer.reversal.failed`

The endpoint verifies the raw request body and Stripe signature, rejects live-mode events, and records event processing/idempotency state.

## Sandbox acceptance checklist

- [ ] A new order creates exactly one pending payment row with `payment_provider=stripe`.
- [ ] The new order is broadcast to eligible washers.
- [ ] A washer without active Stripe Transfers capability cannot claim the order.
- [ ] An Express washer can claim once; a second washer receives a conflict.
- [ ] The customer receives a secure checkout link; raw token is not stored in the database.
- [ ] Checkout displays service price, distance compensation, and optional tip separately.
- [ ] A successful sandbox payment updates the payment and order once and confirms the pickup hold.
- [ ] The receipt email is sent once.
- [ ] Expiring an old Checkout Session does not cancel the order or invalidate a newer session.
- [ ] Refund/dispute webhooks hold or reverse earnings safely.
- [ ] Washer earnings are not transferred until the order is delivered and an administrator releases them.
- [ ] Releasing an earning creates one idempotent Stripe Connect transfer to the assigned Express account.
- [ ] Historical non-Stripe payment evidence remains archived for audit; it is not eligible for new checkout or washer earnings.

## Deployment guardrails

Do not merge this migration or enable auto-deploy until the app build/typecheck and SQL migration have been validated against a disposable staging database. Do not add live Stripe credentials, switch the live webhook, or run the migration against production until sandbox acceptance is complete. Previously applied provider migrations remain immutable history; the forward migration archives legacy records and removes the retired processor from the active schema and runtime code.
