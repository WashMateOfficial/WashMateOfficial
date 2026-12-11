# WashMate Square order checkout — Sandbox setup

This integration replaces Stripe Checkout for customer laundry orders only. Stripe remains in use for existing customer-unlock and washer payout flows until those separate systems are deliberately migrated.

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

The browser redirect never marks an order paid. The signed webhook retrieves the payment and Square order from Square, verifies the WashMate order reference, location, USD currency, and exact amount, and only then marks the local order paid. Duplicate events are safe because the database update only transitions unpaid orders.

## Release rules

Start with Sandbox credentials and Sandbox webhook events. Do not enable live payments until test checkout, webhook delivery, order recording, and washer visibility have all been verified. Stripe credentials remain necessary for the existing customer unlock and washer payout flows.
