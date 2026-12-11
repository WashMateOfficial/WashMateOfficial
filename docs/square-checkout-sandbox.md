# WashMate Square checkout — Sandbox setup

This integration uses Square hosted checkout for both customer laundry orders and the one-time $2.99 customer account-unlock fee. Washer bank verification and washer payouts remain separate Stripe-dependent features.

## Render environment variables

- `SQUARE_ACCESS_TOKEN`: Sandbox access token (secret; never expose to the browser).
- `SQUARE_LOCATION_ID`: WashMate's active Square location ID.
- `SQUARE_ENVIRONMENT`: `sandbox` during testing; do not set to production yet.
- `SQUARE_WEBHOOK_SIGNATURE_KEY`: Signature key for the Square Sandbox webhook subscription.
- `SQUARE_WEBHOOK_URL`: Exact public URL registered in Square, including `https://` and `/api/square/webhook`.

## Square webhook subscription

Create a Sandbox webhook subscription for `payment.updated` and set its notification URL to:

`https://YOUR-WASHMATE-HOST/api/square/webhook`

Copy that subscription's signature key into `SQUARE_WEBHOOK_SIGNATURE_KEY`. The notification URL in Render must exactly match the URL registered with Square.

## Payment verification

The browser redirect never marks a payment complete. The signed webhook retrieves the payment and Square order from Square, verifies the WashMate reference, location, USD currency, and exact amount, and only then records payment. Laundry orders are released to cleared washers only after the verified payment is completed. The one-time customer unlock is recorded only when its current saved Square order is verified as paid.

## Release rules

Start with Sandbox credentials and Sandbox webhook events. Verify both the $2.99 unlock and a laundry order, webhook delivery, payment recording, and washer visibility before enabling live payments. Do not switch to production credentials until Sandbox tests pass. Stripe credentials may still be needed for washer bank verification and payouts; this migration does not replace those features.
