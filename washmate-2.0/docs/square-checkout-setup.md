# WashMate Square checkout setup

WashMate's web checkout now uses Square-hosted Payment Links. Card entry is handled by Square; WashMate does not collect or store card numbers or CVC values.

## Square application permissions

The Square application access token must be authorized for the Checkout, Orders, Payments, and Refunds operations used by WashMate. The required OAuth permissions are `ORDERS_READ`, `ORDERS_WRITE`, and `PAYMENTS_READ`, `PAYMENTS_WRITE`. The Square Checkout API documents `ORDERS_READ`, `ORDERS_WRITE`, and `PAYMENTS_WRITE` for creating hosted payment links; WashMate also reads payments/orders and issues approved refunds.

## Required server-only environment variables

Set these on the WashMate server service (never use a `NEXT_PUBLIC_` prefix):

- `SQUARE_ACCESS_TOKEN` — Square Developer application access token for the matching environment.
- `SQUARE_LOCATION_ID` — location ID belonging to that same Square environment.
- `SQUARE_ENVIRONMENT` — exactly `sandbox` for preview/testing or `production` for the live site.
- `SQUARE_WEBHOOK_SIGNATURE_KEY` — signature key for the matching Square webhook subscription.
- `SQUARE_WEBHOOK_NOTIFICATION_URL` — the exact public URL configured in Square Developer Dashboard, including `/api/square/webhook`.
- `SQUARE_TAX_CONFIGURATION_VERIFIED=true` — production only; set this only after the applicable tax treatment has been confirmed and Square catalog tax rules are configured for custom-amount items, or a qualified tax review confirms that no tax should be collected.

Do not copy production credentials into preview. Square sandbox location IDs and access tokens are different from production. The connected WashMate production location ID is not a sandbox location ID.

## Preview setup

1. In Square Developer Dashboard, create or open the WashMate application and switch to Sandbox.
2. Copy the Sandbox Access Token into Render as `SQUARE_ACCESS_TOKEN`.
3. Use a Sandbox location ID as `SQUARE_LOCATION_ID`.
4. Set `SQUARE_ENVIRONMENT=sandbox`.
5. Create a Sandbox webhook subscription with the notification URL:
   `https://washmate-2-0-preview-tpt9.onrender.com/api/square/webhook`
6. Subscribe to `payment.updated` and `refund.updated`; copy that subscription's signature key into `SQUARE_WEBHOOK_SIGNATURE_KEY`.
7. Set `SQUARE_WEBHOOK_NOTIFICATION_URL` to that exact URL.
8. Save the Render variables and deploy the preview service.

The preview host rejects production-mode Square configuration.

## Production setup

Before enabling live checkout, create a separate Production webhook subscription and set the production access token, production location ID, production signature key, `SQUARE_ENVIRONMENT=production`, and the exact production notification URL. Do not enable production until sandbox checkout, webhook reconciliation, order creation, receipts, and refund tests pass.

## Tax and checkout configuration

The checkout request asks Square to auto-apply taxes to the Square Order. Square's automatic tax feature uses catalog-defined tax rules; ad hoc line items require the tax to apply to custom amounts. The connected WashMate production catalog currently returned no TAX objects, so tax treatment is not yet configured/verified there. Do not set `SQUARE_TAX_CONFIGURATION_VERIFIED=true` or enable live checkout until the correct tax rules (or a documented tax-exempt treatment) have been confirmed. The preview and production locations have separate catalogs and tax settings.

## Webhook behavior

- Square's signature is verified against the exact configured notification URL and raw request body.
- Only a Square payment with status `COMPLETED`, matching the Square order's WashMate payment reference, and a matching paid amount can mark an order as placed.
- Payment and refund webhook events are recorded idempotently.
- Customer and internal receipts are created only after a verified completed payment.
- Refund requests remain human-reviewed. A separate admin action submits an approved refund to Square.

## Important

Never paste access tokens or webhook signature keys into chat, source code, screenshots, or public GitHub files. Add them only as encrypted server environment variables in Render. This setup document intentionally contains no credentials.
