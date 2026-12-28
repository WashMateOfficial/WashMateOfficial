# WashMate Square → Stripe sandbox migration

## Approved rollout decisions

- Stripe sandbox account: WashMate sandbox (test mode only).
- Replace Square for new customer order checkout after successful verification.
- WashMate is the marketplace/platform and remains merchant of record.
- Use Stripe Connect marketplace accounts with an Express dashboard/onboarding experience.
- Use separate charges and transfers so washer funds are not transferred at checkout.
- Washer payout release is manually authorized by WashMate after order completion.
- Current target economics: 80% of service subtotal to the washer, 20% to WashMate; distance compensation tracked separately; 100% of optional tips allocated to the washer. The final transfer calculation must be confirmed against the canonical order/pricing schema before enabling transfers.
- Stripe processing fees and marketplace dispute/refund liability remain with WashMate under this charge model.
- No live-mode charges, production secret changes, production database migrations, or production deploys during this phase.

## Repository findings (app-main audit)

- `artifacts/api-server/src/routes/routes.ts` creates new customer orders through `createSquareOrderCheckoutLink` and validates Square configuration. The retry endpoint also uses Square.
- `artifacts/api-server/src/squareClient.ts` contains Square order checkout and customer-unlock checkout helpers.
- `artifacts/api-server/src/routes/stripeWebhook.ts` verifies signed Stripe webhooks, but currently handles Financial Connections and connected-account bank payout events rather than order checkout payment events.
- `artifacts/api-server/src/stripeClient.ts` has production and sandbox Stripe client helpers. Sandbox mode requires an `sk_test_` key.
- `artifacts/api-server/src/payoutService.ts` already creates Stripe transfers and manual connected-account payouts with idempotency keys. However, its current account provisioning path is Custom-account / Financial Connections oriented and explicitly rejects Express onboarding. This must be reconciled with the approved Express account experience before using it for newly onboarded washers.
- The order storage interface already tracks payment status, checkout session ID, and payment intent ID. Historical rows and legacy Square identifiers must remain readable; do not reinterpret old Square IDs as Stripe IDs.
- `docs/stripe-checkout-sandbox.md` describes a prior test-only checkout path. It must be inspected and either reused safely or superseded; do not assume it is wired into the active order routes.

## Required implementation sequence

1. Inspect the active order schema, existing test-checkout route/webhook, payout admin routes, and client checkout call sites. Identify which app package is deployed to Render before changing runtime code.
2. Add a dedicated Stripe sandbox order-checkout service and authenticated create/retry endpoints. Calculate amounts only from persisted server-side order/pricing data. Use deterministic idempotency keys and order/customer metadata.
3. Add a dedicated raw-body signed webhook route for Checkout/PaymentIntent completion, asynchronous success/failure, expiration, refunds, and disputes. Verify amount, currency, customer, order, and payment state. Redirects must never mark orders paid.
4. Add/verify Connect Express onboarding and persist connected-account IDs. Check transfer capability before release. Do not create new accounts or attach bank accounts in live mode.
5. Build the owner-only payout approval flow. Only completed, paid, assigned orders may be included. Calculate washer allocation from the canonical persisted price breakdown; record service share, distance compensation, and tips separately. Create transfers only after explicit admin approval, with idempotency and durable attempt/reconciliation records. Keep the connected-account bank payout schedule manual.
6. Add/refine database migrations and tests. Preserve legacy Square fields and historical payment records. Do not run schema pushes against production.
7. Update web/mobile checkout clients, environment documentation, and Render sandbox configuration. Remove Square from the active new-order path only after Stripe sandbox verification; keep historical Square webhook/read support until all old transactions are reconciled.
8. Test duplicate webhook delivery, replay/signature failure, amount mismatch, failed/expired payments, repeated checkout retries, refund/dispute handling, washer transfer approval, duplicate approval, transfer failure/reconciliation, and manual bank payout settlement.
9. Open a reviewable PR. Do not merge, deploy, disable Square credentials, or enable live charges without a separate successful sandbox sign-off.

## Environment variables (sandbox only)

- `STRIPE_TEST_SECRET_KEY` — test-mode secret beginning `sk_test_`.
- `STRIPE_TEST_WEBHOOK_SECRET` — test webhook signing secret.
- `STRIPE_PUBLISHABLE_KEY` or the explicitly selected test publishable key, according to the active checkout client.
- A trusted WashMate sandbox return URL.

Never commit credentials. Do not put secret keys in client bundles. Configure secrets only in the intended Render sandbox service after its service identity is verified.

## Explicit non-goals for this phase

- No live Stripe charges or live Connect account creation.
- No production deployment or database mutation.
- No deletion of Square payment history or legacy webhook handling.
- No change to the optional $2.99 subscription until the one-time order checkout and payout lifecycle are stable.
