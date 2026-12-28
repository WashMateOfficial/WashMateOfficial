# WashMate Stripe Checkout and Connect Verification

This runbook is for the Render preview only. Use Stripe test-mode credentials and synthetic customer details. Do not use live credentials or real customer data.

## Preview configuration

1. Confirm the preview service uses \`STRIPE_ENVIRONMENT=sandbox\`.
2. Confirm \`STRIPE_SECRET_KEY\` begins with \`sk_test_\` and \`NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY\` begins with \`pk_test_\`.
3. Confirm \`STRIPE_WEBHOOK_SECRET\` is configured for the Stripe webhook endpoint at \`/api/stripe/webhook\`.
4. Confirm \`STRIPE_CONNECT_WEBHOOK_SECRET\` is configured for the Connect thin-event endpoint at \`/api/stripe/connect-webhook\`.
5. Keep \`STRIPE_CONNECT_ENABLED\` disabled until the platform owner has accepted the Connect platform loss-liability terms and confirmed the sandbox account configuration.
6. Never place secret keys in client bundles, repository files, logs, or customer-facing pages.

## Successful customer checkout

1. Create a synthetic WashMate customer account and a booking in the preview.
2. Confirm the order is saved and broadcast to approved washers without charging the customer.
3. Have an approved test washer claim the order.
4. Confirm the customer receives a secure Stripe checkout link and that the saved payment reservation has \`payment_provider = 'stripe'\`.
5. Complete Stripe Checkout with a Stripe test card, such as \`4242 4242 4242 4242\`, a future expiry, any three-digit CVC, and a valid postal code.
6. Confirm Stripe delivers a valid signed event to \`/api/stripe/webhook\`.
7. In the preview database, verify the payment is marked succeeded, the Stripe PaymentIntent and charge IDs are saved, the pickup hold is confirmed, and the order moves into the paid fulfillment state.
8. Verify exactly one contractor earning is created for the assigned washer and that the optional tip is fully allocated to that washer.
9. Verify the customer receipt is created and the payment confirmation email is sent once.

## Declined payment and retry behavior

1. Start a new synthetic order and claim it with a test washer.
2. Use Stripe's declined test card \`4000 0000 0000 0002\`, with a future expiry, any three-digit CVC, and a valid postal code.
3. Confirm the customer sees a safe payment failure and the order is not marked paid.
4. Retry checkout only through the current WashMate secure checkout flow.
5. Confirm duplicate requests and webhook deliveries do not create duplicate charges, receipts, or contractor earnings.

## Connect onboarding and washer transfer

1. Use the Stripe sandbox account only.
2. Complete Express connected-account onboarding for a test washer.
3. Confirm the connected account is stored in \`stripe_connected_accounts\` and the recipient transfer capability is active before attempting a transfer.
4. Complete the order through delivery.
5. Review the earning in the WashMate admin payout page and approve it.
6. Use the separate administrator action to release the approved Stripe sandbox transfer.
7. Confirm the transfer is linked to the original charge and has a durable transfer reference.
8. Confirm no washer transfer is created at customer checkout and no transfer is released before administrator approval.

## Refunds and disputes

1. Create a refund request for a successful Stripe sandbox payment.
2. Review and approve the request in WashMate.
3. Issue the refund through the Stripe sandbox refund route.
4. Confirm the Stripe webhook updates the refund request and payment status.
5. Confirm a pending refund or dispute holds the associated washer earning; if a transfer already exists, verify the reversal/reconciliation path.
6. Do not issue live refunds during staging.

## Historical payment records

Historical records from the retired processor are archived in the restricted \`legacy_payment_records\` table before processor-specific columns and integration tables are removed. They are not eligible for a new charge or a new Stripe refund. Do not delete or overwrite this archive as part of routine testing.

## Acceptance checklist

- New orders use Stripe only.
- Signed Stripe webhooks, not browser redirects, determine payment success.
- Order, customer, amount, currency, and payment references match before fulfillment is unlocked.
- Duplicate webhook delivery and checkout retries are idempotent.
- Washers are assigned without any external payment-account dependency.
- Washer earnings follow the 80/20 service-subtotal split, separate distance compensation, and 100% tip pass-through.
- Stripe transfers require delivered order status, administrator approval, and active transfer capability.
- Historical payment evidence remains archived and no longer participates in new checkout.
- No live credentials, live charges, or production deployment are used in this test.
