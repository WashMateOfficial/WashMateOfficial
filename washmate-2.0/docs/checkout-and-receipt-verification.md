# WashMate checkout and receipt verification

This runbook is for the Render preview only. Use Square Sandbox credentials and synthetic customer details. Do not use live credentials or real customer data.

## Safety checks before testing

1. Confirm the preview service has `SQUARE_ENVIRONMENT=sandbox`, a Sandbox access token, and a Sandbox location ID.
2. Confirm the preview host is `washmate-2-0-preview-tpt9.onrender.com`. The checkout API rejects production-mode Square configuration on this host.
3. Use a dedicated signed-in WashMate test customer and synthetic contact details plus a synthetic Kansas City-area address in a supported county.
4. Confirm the Square Sandbox webhook subscription points to `https://washmate-2-0-preview-tpt9.onrender.com/api/square/webhook` and subscribes to `payment.updated` and `refund.updated`.
5. Confirm `SQUARE_WEBHOOK_NOTIFICATION_URL` exactly matches the URL configured in Square Developer Dashboard and `SQUARE_WEBHOOK_SIGNATURE_KEY` belongs to that Sandbox subscription.
6. Confirm the Square Sandbox location has the applicable tax configuration. The checkout request asks Square to auto-apply taxes.
7. Apply the Square checkout schema migration to the preview database only after reviewing current Supabase migration history and drift. Do not blindly replay migrations.

## Successful checkout test

1. Open `/book` on the preview and sign in with the dedicated test customer.
2. Enter synthetic contact and pickup details for a supported Missouri or Kansas county.
3. Choose standard wash & fold or mixed load, select bag count/fill, and continue to the estimate.
4. Select **Continue to secure checkout**. Confirm the browser opens a Square-hosted checkout page.
5. Use Square's current Sandbox test values. For a standard successful Visa test, Square documents `4111 1111 1111 1111`, CVV `111`, any future expiry, and a valid US postal code.
6. Complete the Sandbox payment and wait for the WashMate success page to confirm the payment and placed order.
7. In Square Sandbox, verify the payment is `COMPLETED`, the webhook delivery succeeded, and the payment references the expected Square order.
8. In Supabase, verify one matching `payments` row with `payment_provider = 'square'` and `status = 'succeeded'`, one `customer_receipts` row, and one `washmate_receipts` row for the order.
9. Sign in as the test customer and open `/account/receipts`. Confirm receipt number, order number, itemized service, pickup/delivery fee, tax, and total paid.
10. Sign in with an authorized admin account and open `/admin/receipts`. Confirm the internal archive record is visible to admins only.
11. Confirm receipt files are in the private `washmate-customer-receipts` and `washmate-internal-records` buckets. Neither bucket should be public.

## Failed-payment test

1. Start another test booking with the same dedicated test account.
2. In Square Sandbox hosted checkout, use Square's documented declined-card test value `4000 0000 0000 0002`, with a future expiry, CVV `111`, and a valid postal code.
3. Confirm the customer receives a clear failure/recovery message and no paid order or receipt is created.
4. Confirm PostHog records `checkout_attempted` and `checkout_failed` with a coarse failure code only.

## Refund test

1. Use a successful Sandbox payment from the dedicated test account.
2. Submit a refund request through WashMate support.
3. Confirm the request remains `pending_review` until an authorized admin explicitly approves it.
4. Use the separate admin action to submit the approved refund to Square Sandbox.
5. Confirm the Square refund webhook updates the refund request and the payment/order totals. Do not issue live refunds during testing.

## Expected checkout telemetry and logging

- Browser analytics: `checkout_attempted`, `checkout_started`, and `checkout_failed`.
- Server logs: structured request ID, provider, checkout stage, coarse status, and error class only. Do not log customer PII, pickup addresses, notes, access tokens, webhook signature keys, hosted checkout URLs, or raw provider/database errors.
- A failed attempt should retain the user's form values and show a retry path plus a link to `/help`.

## Receipt record design

- `customer_receipts`: customer-visible receipt metadata protected by row-level security.
- `washmate_receipts`: private internal financial archive with payment event/provider identifiers and immutable receipt snapshot.
- Customer receipt HTML and internal archive HTML are stored in separate private Storage buckets.
- Receipt creation is triggered only after a signed Square webhook confirms a completed payment and the saved WashMate order/payment references match.
- Receipt number allocation and order-level uniqueness make webhook retries idempotent.
- Customer access: `/account/receipts`; authorized admin access: `/admin/receipts`.

## Important

A receipt is evidence of a successfully recorded payment, not merely a checkout attempt. No receipt should be issued for an abandoned, expired, or declined checkout. Never test this runbook with production mode or by charging a real card.
