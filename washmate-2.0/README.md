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

The development application includes a responsive Next.js customer experience, Supabase authentication and database integration, customer booking and estimate flow, server-side Stripe Checkout, payment webhook/status handling, and an Expo customer-app foundation with booking, checkout return, and order-history screens. Admin and provider capabilities remain subject to their own verification. A successful source build does not prove live checkout, fulfillment, or production readiness; run the documented end-to-end tests against the deployed preview before accepting customers.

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

- [Product plan](PRODUCT_PLAN.md)
- [Architecture decisions](ARCHITECTURE.md)
- [Build milestones](MILESTONES.md)

## Deployment and safety boundary

The Render service for the development preview is configured to deploy the `washmate-2.0-foundation` branch. Use test-mode Stripe credentials in the preview and verify the active Stripe mode before testing checkout. Never expose Stripe secret keys or the Supabase service-role key to browser or mobile code. Do not alter production payment settings, DNS, or the legacy production app as part of preview testing. Production release requires a separate approval and a completed end-to-end acceptance test.

## Analytics setup

WashMate's website and Expo app include privacy-conscious PostHog instrumentation. Configure the same PostHog project token and host in the web and mobile environment variables to connect anonymous visits with authenticated Supabase user IDs. See the mobile README for the event list and privacy exclusions. Tracking is disabled until a project token is configured; session replay and autocapture are off.

The web application build is validated by the `WashMate web validation` GitHub Actions workflow.


## Analytics

- Google Analytics 4 uses the existing WashMate GA4 property. Set `NEXT_PUBLIC_GA_MEASUREMENT_ID` to that property's Measurement ID (format `G-XXXXXXXXXX`) in the deployment environment; the integration remains inactive until configured.
- GA4 page views omit query strings to avoid collecting customer-entered booking data. Custom events share the privacy-filtered event taxonomy with PostHog.
- Do not put secrets or customer-identifying data in analytics event properties.
