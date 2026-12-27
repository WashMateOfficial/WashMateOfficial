# WashMate 2.0

A clean, independently maintained rebuild of WashMate.

## Working principles

- Preserve the existing legacy application while the replacement is developed.
- Keep new work on reviewed branches until reviewed and explicitly approved.
- Do not require Replit.
- Keep source code in GitHub and document setup so the project can be moved between development environments.
- Use Square Sandbox credentials only during development.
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

The development application includes a responsive Next.js customer experience, Supabase authentication and database integration, customer booking and estimate flow, Square Web Payments card checkout, washer Square OAuth, encrypted seller-token storage and refresh, assigned-washer reservation, Square payment/refund/dispute webhook handling, and an Expo customer-app foundation.

The Square seller-connected payout code is under Sandbox validation only. A successful source build does not prove payment, fulfillment, or production readiness; complete seller authorization and end-to-end Sandbox tests before accepting customers.

The current booking page and database checkout function still implement a per-pound calculation ($2.79/lb, $35 minimum, and $5.99 pickup/delivery). This does **not** match the owner's previously approved $25/$35/$45 tiered pricing. Do not treat the current calculation as approved customer pricing or enable checkout until the owner confirms the tier-to-load mapping and the customer estimate, server-side order calculation, and washer accounting are updated together.

The current order creation function stores zero tax and marks tax treatment as pending review. Live checkout must remain disabled until applicable tax treatment and collection are reviewed and implemented.

Do not promise automated post-pickup weight adjustments, recurring membership billing, provider dispatch, or pickup-slot scheduling beyond the features that are implemented and tested.

## Initial MVP scope

1. Customer account and address management.
2. Service selection and transparent quote.
3. Pickup/delivery scheduling and order status.
4. Provider onboarding, availability, job acceptance, and earnings view.
5. Admin tools for service areas, pricing, orders, providers, refunds, and support.
6. Secure checkout and payment status handling.
7. Operational notifications and basic audit trail.

## Project documents

- [Product plan](PRODUCT_PLAN.md)
- [Architecture decisions](ARCHITECTURE.md)
- [Build milestones](MILESTONES.md)

## Deployment and safety boundary

Render is the intended hosting platform for WashMate 2.0. The currently audited Render service is a preview service, not a verified production service. Keep it on Square Sandbox credentials and `SQUARE_ENVIRONMENT=sandbox`. Configure the Square application ID, application secret, exact OAuth callback URL, webhook signature key, exact webhook notification URL, and a unique base64-encoded 32-byte token-encryption key as server-only environment variables.

Register `/api/square/connect/callback` as the Square OAuth redirect URL and `/api/webhooks/square` as the webhook endpoint; subscribe to the payment, refund, dispute, and OAuth authorization-revoked events that the application handles. Never expose Square OAuth tokens, Square application secrets, webhook signing keys, or the Supabase service-role key to browser or mobile code.

Do not alter legacy Vercel hosting, production DNS, production payment settings, or production database records as part of preview fixes. Production release requires a separate production service, verified configuration, and completed end-to-end acceptance tests.

## Analytics setup

WashMate's website and Expo app include privacy-conscious PostHog instrumentation. Configure the same PostHog project token and host in the web and mobile environment variables to connect anonymous visits with authenticated Supabase user IDs. See the mobile README for the event list and privacy exclusions. Tracking is disabled until a project token is configured; session replay and autocapture are off.

The web application build is validated by the `WashMate web validation` GitHub Actions workflow.

## Google Analytics

- Google Analytics 4 uses the existing WashMate GA4 property. Set `NEXT_PUBLIC_GA_MEASUREMENT_ID` to that property's Measurement ID (format `G-XXXXXXXXXX`) in the deployment environment.
- GA4 page views omit query strings to avoid collecting customer-entered booking data. Custom events share the privacy-filtered event taxonomy with PostHog.
- Do not put secrets or customer-identifying data in analytics event properties.

## Square seller-connected payout flow

- A washer connects their own Square seller account at `/washer/payouts`.
- Every new order is broadcast to all approved washers; the first washer to claim it is assigned. Checkout is created only after assignment.
- The customer card is tokenized by Square Web Payments SDK; the server creates payment using the assigned washer's OAuth token and a server-calculated application fee.
- The current code's washer target is $27 per standard bag plus one $5.99 pickup/delivery payment per order. Confirm that compensation model against the approved customer pricing and actual processor fees before launch.
- The current code's customer price calculation ($2.79/lb, $35 minimum, $5.99 pickup/delivery) is not the approved $25/$35/$45 tiered pricing. Keep checkout disabled until the pricing mapping and implementation are reconciled.
- Taxes and tips must be handled separately and disclosed before payment. The platform application fee must not be added as an undisclosed customer surcharge.
- Refund requests are processed by an admin through the connected seller account. Square refund and dispute events are recorded for reconciliation.
- Seller proceeds settle to the washer's Square account according to Square's payout schedule. WashMate does not promise instant bank payouts.

The preview requires Square Sandbox application credentials and at least one Sandbox seller account that has completed OAuth, is approved in WashMate, and has an active service location. Live checkout is guarded by `SQUARE_LIVE_CHECKOUT_ENABLED=false` and must remain disabled until pricing, tax configuration, and production acceptance testing are complete. If no eligible seller exists for a pickup, checkout must fail closed and no customer payment may be taken. No production credentials, production database migrations, live payment routing, or production deployment are included in preview work.

## Production blockers

- The Expo mobile source has been updated to use the secure Square checkout handoff and collect pickup scheduling, but a native EAS build has not been run. Link the app to the correct WashMate Expo project before submitting or distributing a new iOS/Android build.
- The order creation database function currently stores zero tax and marks tax treatment as `tax_configuration_pending_review`. Do not enable live checkout until service tax treatment and location-specific tax configuration have been reviewed and implemented.
- The preview still needs verified Square Developer application credentials and a webhook signing key. Register the exact OAuth callback and webhook notification URLs from the Render preview environment in the Square application.
- A full Sandbox payment test still requires at least one Sandbox washer account connected through OAuth, approved in WashMate, and an end-to-end order, refund, and webhook reconciliation test.
- The approved $25/$35/$45 pricing tiers need an explicit mapping to supported load sizes. The customer estimate, server-side checkout calculation, payment amount, and washer payout model must agree before checkout is enabled.
- Verify the Supabase project URL, Auth redirect/recovery settings, database migration state, RLS policies, and customer/provider/admin permissions for the intended Render environment.
- Create and verify a separate Render production service and production domain before directing live customer traffic to WashMate 2.0.
