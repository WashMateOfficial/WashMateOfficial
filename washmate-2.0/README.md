# WashMate 2.0

A clean, independently maintained rebuild of WashMate.

## Working principles

- Preserve the existing production site and legacy application while the replacement is developed.
- Keep all new work on the `washmate-2.0-foundation` branch until reviewed and explicitly approved.
- Do not require Replit.
- Keep source code in GitHub and document setup so the project can be moved between development environments.
- Use test-mode payment credentials only during development.
- Never commit secrets, API keys, passwords, customer data, or provider identity documents.

## Product direction

WashMate is a two-sided laundry marketplace: customers place orders, independent laundry providers fulfill them, and WashMate earns configured service fees and/or commissions.

Initial intended market: Greater Kansas City, Missouri and Kansas. Exact launch ZIP codes must be confirmed before accepting orders.

## Run locally

Requirements: Node.js 20 or later and npm.

```bash
cd washmate-2.0
npm install
npm run dev
```

Open http://localhost:3000.

## Current status

The development application includes a responsive Next.js customer experience, Supabase authentication and database integration, customer booking and estimate flow, Square Web Payments card checkout, washer Square OAuth, encrypted seller-token storage and refresh, assigned-washer reservation, Square payment/refund/dispute webhook handling, and an Expo customer-app foundation. The Square seller-connected payout code is under Sandbox validation only. A successful source build does not prove payment, fulfillment, or production readiness; complete seller authorization and end-to-end Sandbox tests before accepting customers.

The current booking price disclosures and supported service types are defined in the application. Do not promise automated post-pickup weight adjustments, recurring membership billing, provider dispatch, or pickup-slot scheduling until those features are implemented and tested.

## Initial MVP scope

1. Customer account and address management.
2. Service selection and transparent quote.
3. Pickup/delivery scheduling and order status.
4. Provider onboarding, availability, job acceptance, and earnings view.
5. Admin tools for service areas, pricing, orders, providers, refunds, and support.
6. Secure checkout and payment status handling.
7. Operational notifications and basic audit trail.

## Project documents

- [Resend + Render email setup](RESEND_RENDER_SETUP.md)

- [Product plan](PRODUCT_PLAN.md)
- [Architecture decisions](ARCHITECTURE.md)
- [Build milestones](MILESTONES.md)

## Deployment and safety boundary

The Render preview must use Square Sandbox credentials and the `SQUARE_ENVIRONMENT=sandbox` setting. Configure the Square application ID, application secret, exact OAuth callback URL, webhook signature key, exact webhook notification URL, and a unique base64-encoded 32-byte token-encryption key as server-only environment variables. Register `/api/square/connect/callback` as the Square OAuth redirect URL and `/api/webhooks/square` as the webhook endpoint; subscribe to payment, refund, dispute, and OAuth authorization-revoked events. Never expose Square OAuth tokens, Square application secrets, webhook signing keys, or the Supabase service-role key to browser or mobile code. Do not alter production payment settings, DNS, or the legacy production app as part of preview testing. Production release requires a separate approval and a completed end-to-end acceptance test.

## Analytics setup

WashMate's website and Expo app include privacy-conscious PostHog instrumentation. Configure the same PostHog project token and host in the web and mobile environment variables to connect anonymous visits with authenticated Supabase user IDs. See the mobile README for the event list and privacy exclusions. Tracking is disabled until a project token is configured; session replay and autocapture are off.

The web application build is validated by the `WashMate web validation` GitHub Actions workflow.


## Analytics

- Google Analytics 4 uses the existing WashMate GA4 property. Set `NEXT_PUBLIC_GA_MEASUREMENT_ID` to that property's Measurement ID (format `G-XXXXXXXXXX`) in the deployment environment; the integration remains inactive until configured.
- GA4 page views omit query strings to avoid collecting customer-entered booking data. Custom events share the privacy-filtered event taxonomy with PostHog.
- Do not put secrets or customer-identifying data in analytics event properties.

## Square seller-connected payout flow

- A washer connects their own Square seller account at `/washer/payouts`.
- Every new order is broadcast to all fully approved, eligible washers; the first washer to claim it is assigned. Checkout is created only after assignment.
- The customer card is tokenized by Square Web Payments SDK; the server creates payment using the assigned washer's OAuth token and a server-calculated application fee that targets $27 per standard bag plus one $5.99 pickup/delivery payment for the washer.
- Customer launch pricing is $2.79/lb with a $35 minimum plus a flat $5.99 pickup/delivery fee. The $5.99 fee is passed through to the washer once per order. Taxes and tips are handled separately; the platform application fee is not a separate customer surcharge.
- The admin payout policy is displayed at `/admin/payout-settings`; new orders use the fixed per-bag compensation model.
- Refund requests are processed by an admin through the connected seller account. Square refund and dispute events are recorded for reconciliation.
- Seller proceeds settle to the washer's Square account according to Square's payout schedule. WashMate does not promise instant bank payouts.

The preview requires real Square Sandbox application credentials and at least one Sandbox seller account that has completed OAuth, is approved and online in WashMate, and has an active service location. Live checkout is guarded by `SQUARE_LIVE_CHECKOUT_ENABLED=false` and must remain disabled until tax configuration and production acceptance testing are complete. If no eligible seller exists for a pickup, checkout fails closed and no customer payment is taken. No production credentials, production database migrations, live payment routing, or deployment are included in this development work.


## Production blockers

- The Expo mobile source has been updated to use the secure Square checkout handoff and collect pickup scheduling, but a native EAS build has not been run. The mobile app configuration does not yet identify the intended EAS project; link it to the correct WashMate Expo project before submitting or distributing a new iOS/Android build.

- The order creation database function currently marks tax treatment as `tax_configuration_pending_review` and stores zero tax. The Square implementation does not yet calculate or collect applicable sales tax. Do not enable live checkout until WashMate's service tax treatment and location-specific tax configuration have been reviewed and implemented.
- The preview still needs the Square Developer application ID and secret, plus the webhook signing key from the Square Developer Dashboard. The OAuth callback and webhook URLs are prefilled in the preview environment; register those exact URLs in the Square application.
- A full Sandbox payment test still requires at least one real Sandbox washer account connected through OAuth, approved and online in WashMate, and an end-to-end order/refund test.
