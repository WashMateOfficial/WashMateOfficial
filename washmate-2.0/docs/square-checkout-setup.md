# WashMate Square seller-connected checkout setup

WashMate uses a **marketplace payment flow**, not Square-hosted Payment Links and not WashMate's own merchant account for normal washer orders.

Customers book and check out on WashMate. The customer-facing checkout page uses Square Web Payments SDK to tokenize card details. After an approved washer has connected a Square seller account and is assigned to an order, WashMate's server creates the Square payment using that washer's OAuth-authorized access token and includes WashMate's application fee.

The washer is the Square seller for the transaction. Square deducts its processing fee, credits WashMate's application fee to the platform, and credits the remaining seller proceeds to the washer's Square balance under Square's settlement schedule. WashMate does not promise instant bank payouts and does not manually hold and distribute washer earnings in the normal marketplace flow.

## Payment and commission rules

- Approved WashMate laundry-service split: **65% to the washer and 35% to WashMate**, calculated on the laundry subtotal only.
- The washer also receives the full **$5.99 pickup/delivery fee**. It is separate from the laundry split.
- Customer laundry subtotal tiers: 1 bag $25, 2 bags $35, 3 bags $45; 4 or more bags require a custom quote before payment.
- Calculate all allocations in integer cents and save the commission rate and amounts with the order before checkout.
- The WashMate application fee is not a separate customer-facing surcharge. Square processing is accounted for separately; the target washer amount must not be silently reduced by an estimated processor fee.
- Taxes and tips are not part of the 35% commission base. Do not enable live checkout until tax treatment and actual fee reconciliation are verified.
- Refunds, disputes, chargebacks, and adjustments must be reflected in the order/payment ledger and the applicable customer/provider terms.

## Required server-only environment variables

Configure these on the WashMate server service. Never expose them in browser or mobile code, and never commit their values:

- `SQUARE_ENVIRONMENT` — exactly `sandbox` for preview/testing or `production` for the live environment.
- `SQUARE_APPLICATION_ID` — Square application ID for the matching environment.
- `SQUARE_APPLICATION_SECRET` — Square application secret for the matching environment.
- `SQUARE_OAUTH_REDIRECT_URL` — exact registered OAuth callback URL, ending in `/api/square/connect/callback`.
- `SQUARE_TOKEN_ENCRYPTION_KEY` — base64-encoded 32-byte key used for AES-256-GCM encryption of seller OAuth tokens at rest.
- `SQUARE_WEBHOOK_SIGNATURE_KEY` — signature key for the webhook subscription in the matching environment.
- `SQUARE_WEBHOOK_NOTIFICATION_URL` — exact public webhook URL registered in Square, ending in `/api/square/webhook`. This must match the registered URL byte-for-byte because Square includes it in the HMAC signature.
- `NEXT_PUBLIC_SITE_URL` — canonical WashMate site origin used to construct customer checkout links.

Production-only release gates:

- `SQUARE_LIVE_CHECKOUT_ENABLED=true` is required before the production service can create or accept live checkout.
- `SQUARE_TAX_CONFIGURATION_VERIFIED=true` is also required by both the admin checkout-link route and the payment route. Keep it unset until the Missouri/Kansas tax treatment for WashMate's actual seller/agency arrangement has been reviewed and the checkout tax calculation/configuration has been implemented and verified. A Square catalog tax object by itself is not proof that the app calculates the correct tax for each order.

The preview host must use Sandbox credentials and `SQUARE_ENVIRONMENT=sandbox`. Never copy production credentials into preview.

## Seller OAuth permissions

The washer authorization flow requests:

- `MERCHANT_PROFILE_READ`
- `PAYMENTS_READ`
- `PAYMENTS_WRITE`
- `PAYMENTS_WRITE_ADDITIONAL_RECIPIENTS`

The additional-recipient permission is required for the application-fee payment flow. WashMate validates the returned OAuth token identity and required scopes, checks for an active US/USD Square location, encrypts access and refresh tokens before storage, refreshes tokens server-side, and pauses seller eligibility when reauthorization is required.

## Customer-to-washer payment sequence

1. A customer submits a booking request on WashMate. The request reserves an available pickup window; it does not charge the customer.
2. An administrator assigns an approved washer who has completed required onboarding and has an active Square seller connection.
3. WashMate creates a short-lived, single-use internal checkout session and sends the customer to WashMate's `/checkout/square` page. This is a WashMate checkout URL, not a Square Payment Link.
4. Square Web Payments SDK tokenizes the card details in the browser. WashMate does not receive or store raw card numbers or CVVs.
5. WashMate's server verifies the order, customer, assigned washer, payment record, saved amount, and commission. It calls Square's Payments API using the assigned washer's OAuth token, a stable idempotency key, and `app_fee_money`.
6. A successful payment confirms the order and pickup reservation. If the result is still processing, the customer is directed to check order status rather than submit a duplicate charge.
7. Signed Square webhooks are verified against the exact notification URL and raw request body. Payment/refund events are recorded idempotently and used to reconcile payment state and receipts.
8. Approved refunds are submitted through the assigned seller's Square account and reconciled through Square refund events.

If no eligible, approved, connected washer can be assigned, WashMate must fail closed: do not create a payable checkout session and do not collect payment.

## Sandbox setup and acceptance testing

1. Open the WashMate Square Developer application and select Sandbox.
2. Configure the Sandbox application ID and secret in the preview service.
3. Register the exact OAuth callback URL:
   `https://washmate-2-0-preview-tpt9.onrender.com/api/square/connect/callback`
4. Register the exact webhook URL:
   `https://washmate-2-0-preview-tpt9.onrender.com/api/square/webhook`
5. Create one Sandbox webhook subscription using the canonical endpoint above. Subscribe to the payment, refund, dispute, and OAuth authorization-revoked events used by the application. Store that subscription's Sandbox signature key in the preview service. Do not register the legacy `/api/webhooks/square` path.
6. Configure a base64-encoded 32-byte token-encryption key and set `SQUARE_ENVIRONMENT=sandbox`.
7. Create or use a Square Sandbox seller account, complete the washer OAuth connection, and verify that its active US/USD location is saved.
8. Complete washer approval/onboarding, set the washer online with an active service area, and assign a test order.
9. Run the full Sandbox flow: customer card tokenization, payment with application fee, seller proceeds, signed webhook, order confirmation, receipts, refund, and refund webhook reconciliation.

A build or successful OAuth redirect alone is not proof of payment readiness. Do not use a real customer card or enable live checkout as part of Sandbox testing.

## Production release gates

Do not enable live payments until all of the following are complete:

- Square confirms the applicable seller-connected marketplace terms and responsibility allocation for WashMate's integration.
- Missouri and Kansas tax treatment is reviewed for the actual service and contractual structure.
- Any applicable taxes/surcharges are calculated and included correctly in checkout, or a documented tax determination confirms they do not apply.
- Sandbox end-to-end payment, webhook, receipt, refund, and reconciliation tests pass.
- Washer onboarding, approval, seller OAuth, and service-area eligibility are verified.
- A separate production database and production service are configured and reviewed.
- Production Square credentials, OAuth callback, webhook subscription, and tax controls are independently verified.

## Security reminders

- Never expose Square access/refresh tokens, application secrets, webhook signing keys, or the Supabase service-role key to browser/mobile clients, logs, analytics, or source control.
- Never store card numbers or CVVs.
- Do not use WashMate's platform OAuth token as a substitute for the assigned washer's seller token when charging a washer-connected order.
- Preserve historical payment records and legacy Stripe identifiers for audit/refund history; do not delete them as part of this Square implementation.
