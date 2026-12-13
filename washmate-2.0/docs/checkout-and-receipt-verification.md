# WashMate checkout and receipt verification

This runbook is for the Render preview only. Do not use live Stripe credentials or real customer data.

## Safety checks before testing

1. Confirm the preview service uses a Stripe **test** secret key (`sk_test_`) and the matching test-mode publishable key where applicable. Never paste secret values into logs, chat, or this document.
2. Confirm the preview host is `washmate-2-0-preview-tpt9.onrender.com`. The checkout API rejects live-mode keys on this host.
3. Use a dedicated signed-in WashMate test customer and synthetic contact details plus a synthetic Kansas City-area address in a supported county. Do not use a real customer's details.
4. Confirm the Stripe test-mode webhook points to the preview's `/api/stripe/webhook` endpoint and includes `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, and `checkout.session.expired`.
5. The receipt schema and private storage buckets are already present in the connected Supabase project. Do not replay migrations manually.

## Successful checkout test

1. Open `/book` on the preview and sign in with the dedicated test customer.
2. Enter synthetic contact and pickup details for a supported Missouri or Kansas county.
3. Choose standard wash & fold or mixed load, select bag count/fill, and continue to the estimate.
4. Select **Continue to secure checkout**.
5. In Stripe's hosted test checkout, use Stripe's standard successful test card `4242 4242 4242 4242`; use any future expiry date, any three-digit CVC, and a valid test billing ZIP.
6. Complete the test payment and wait for the WashMate success page to confirm the payment and placed order.
7. In Stripe test mode, verify the Checkout Session, PaymentIntent, and successful webhook delivery.
8. In Supabase, verify one matching `payments` row with `status = 'succeeded'`, one `customer_receipts` row, and one `washmate_receipts` row for the order.
9. Sign in as the test customer and open `/account/receipts`. Open the receipt and confirm receipt number, order number, itemized service, pickup/delivery fee, tax, and total paid.
10. Sign in with an authorized admin account and open `/admin/receipts`. Confirm the internal archive record is visible to admins only.
11. Confirm the receipt files are in the private `washmate-customer-receipts` and `washmate-internal-records` buckets. Customer downloads must use the short-lived signed URL route; neither bucket should be public.

## Failed-payment test

1. Start another test booking with the same dedicated test account.
2. In Stripe test checkout, use Stripe's standard declined test card `4000 0000 0000 0002`, any future expiry, any three-digit CVC, and a valid test ZIP.
3. Confirm the UI gives a clear recovery message and no paid order or receipt is created.
4. Confirm PostHog records `checkout_attempted` and `checkout_failed` with a coarse failure code only.

## Expected checkout telemetry and logging

- Browser analytics: `checkout_attempted`, `checkout_started`, and `checkout_failed`.
- Server logs: structured `requestId`, checkout stage, coarse failure code/status, and error class only. Do not log customer PII, pickup addresses, notes, Stripe secrets, session URLs, or raw provider/database error messages.
- A failed attempt should retain the user's form values and show a retry path plus a link to `/help`.

## Receipt record design already in the application

- `customer_receipts`: customer-visible receipt metadata protected by row-level security.
- `washmate_receipts`: private internal financial archive with Stripe event/session/payment identifiers and immutable receipt snapshot.
- Customer receipt HTML and internal archive HTML are stored in separate private Storage buckets.
- Receipt creation is triggered only after Stripe's signed webhook confirms the session is paid and the saved order/payment metadata matches.
- Receipt number allocation and order-level uniqueness make webhook retries idempotent.
- Customer access: `/account/receipts`; authorized admin access: `/admin/receipts`.

## Important

A receipt is evidence of a successfully recorded payment, not merely a checkout attempt. No receipt should be issued for an abandoned, expired, or declined checkout. Never test this runbook with live mode or by charging a real card.
