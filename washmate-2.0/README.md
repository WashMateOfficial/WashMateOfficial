# WashMate 2.0

A clean, independently maintained rebuild of WashMate.

## Working principles

- Preserve the legacy application while the replacement is developed.
- Keep new work on reviewed branches until reviewed and explicitly approved.
- Render is the primary hosting and staging path; do not restore the legacy Vercel deployment unless explicitly reconsidered.
- Use Stripe Sandbox credentials only in the preview environment.
- Never commit secrets, API keys, passwords, customer data, or provider identity documents.

## Product direction

WashMate is a two-sided laundry marketplace: customers place orders, independent laundry providers fulfill them, and WashMate earns configured service commissions.

Initial intended market: Greater Kansas City, Missouri and Kansas. Exact launch ZIP codes must be confirmed before accepting live orders.

## Run locally

Requirements: Node.js 22 or later and npm.

```bash
cd washmate-2.0
npm install
npm run dev
```

Open http://localhost:3000.

## Current status

The development application includes a responsive Next.js customer experience, Supabase authentication and database integration, customer booking and estimate flow, washer dispatch/claim, Stripe-hosted customer Checkout, signed Stripe webhook reconciliation, Stripe Connect recipient onboarding, an admin payout release control, and an Expo customer-app foundation.

Customer orders are broadcast to approved washers. The first washer to claim an order is assigned; only then does WashMate email the customer a secure Stripe Checkout link. The customer is not charged when submitting the booking request.

New washer payouts use Stripe Connect Accounts v2 recipient accounts with the stripe_transfers capability and Stripe-hosted Accounts v2 onboarding links. WashMate charges the customer on its platform account and makes a separate transfer to the washer only after delivery and admin approval. The platform pays Stripe processing fees and is responsible for refunds, disputes, and negative balances in this selected configuration.

The current staging compensation model is 80% of the laundry service subtotal to the washer and 20% gross commission to WashMate. The distance fee is passed through to the washer separately, and 100% of optional tips are added to washer earnings. Treat the 80/20 split as a launch-testing rate, not a validated permanent rate.

The current staging price function uses $25 for one bag, $35 for two bags, and $45 for three bags, plus a $5.99 distance fee. These are the values currently implemented across the booking estimate and server-side order creation; they still require owner confirmation before production. The app currently limits standard self-service orders to three bags; larger or special-care loads require a custom quote.

The order creation function stores zero tax and marks tax treatment as pending review. Do not enable live checkout until applicable tax treatment and collection are reviewed and implemented.

Do not promise automated post-pickup weight adjustments, recurring membership billing, or operational features beyond what is implemented and tested.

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

Render is the primary hosting platform for WashMate 2.0. The audited Render service is a preview service, not a verified production service. Its Stripe environment is explicitly set to sandbox; the Stripe helper rejects live secret keys.

Required server-side preview variables:

- STRIPE_ENVIRONMENT=sandbox
- STRIPE_SECRET_KEY — test key beginning with sk_test_
- NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY — test publishable key beginning with pk_test_
- STRIPE_WEBHOOK_SECRET — signing secret for the test-mode webhook endpoint

The customer booking API fails closed until all required Stripe staging configuration is present. Keep all secret keys and webhook signing secrets server-side; never place them in browser or mobile environment variables.

Before creating washer connected accounts, switch the Stripe Dashboard to test mode, enable Radar for Platforms, and accept the platform loss-liability terms. WashMate's selected separate-charges-and-transfers configuration makes WashMate responsible for processor fees, refunds, disputes, and negative balances.

The Stripe sandbox webhook endpoint is registered at /api/stripe/webhook. It verifies Stripe signatures and accepts only sandbox events. Subscribe to Checkout completion/expiration/async outcomes, payment_intent.succeeded, charge.refunded, charge.dispute.created, charge.dispute.closed, refund.created, refund.updated, refund.failed, and transfer.reversed. The handler also supports transfer.reversal.failed if Stripe enables that event later. The sandbox account currently denies access, so the payout and webhook code keep affected washer earnings on hold when a reversal call fails.

Accounts v2 capability updates use a separate thin-event destination at /api/stripe/connect-webhook. Configure a Stripe Workbench event destination with payload format Thin and subscribe to v2.core.account[configuration.recipient].capability_status_updated, v2.core.account[requirements].updated, and v2.core.account.closed. Store that destination's signing secret in STRIPE_CONNECT_WEBHOOK_SECRET; do not reuse the snapshot webhook secret. The thin-event handler verifies the signature and retrieves the current recipient account state before updating WashMate.

Legacy Square webhook verification remains only for historical reconciliation. New customer checkout, washer onboarding, and washer payouts no longer use Square. The old Square checkout page and Square OAuth start and callback flows are retired.

Do not alter legacy Vercel hosting, production DNS, production payment settings, or production database records as part of preview work. Production release requires a separate production service, verified configuration, and completed end-to-end acceptance tests.

## Stripe payment and payout flow

- A customer submits a booking request; no payment is collected at that step.
- Approved washers receive the dispatch broadcast; the first washer to claim is assigned.
- The customer receives a secure Stripe Checkout link by email after the washer claim.
- Checkout offers optional 0%, 10%, 15%, or 20% tips. The full tip is added to the washer's earnings.
- The platform charge is created on WashMate's Stripe account. The washer transfer is separate and delayed until the order is delivered and the earning is admin-approved.
- The transfer amount includes 80% of the service subtotal, the full distance fee, and the full optional tip. WashMate retains 20% of the service subtotal before platform-paid processing costs.
- The application fee parameter is not used with this separate-charges-and-transfers design.
- Actual Stripe processing fees are recorded from the charge balance transaction.
- Admin refunds require human approval and route to the original payment provider (Stripe for new orders; Square only for historical Square payments). Stripe refund.created, refund.updated, refund.failed, and charge.refunded webhooks reconcile the refund queue. Pending and failed refunds keep washer earnings on hold until Stripe reports a final outcome. Only succeeded refunds count toward the refunded total; full refunds after a Stripe transfer trigger a separate transfer reversal, while partial refunds after payout require manual reconciliation. The Stripe refund flow does not use reverse_transfer.
- Washer onboarding uses Stripe-hosted Accounts v2 onboarding Account Links. Once transfers are active, washers can access their Stripe Express Dashboard through an Accounts v2 account_dashboard link to view earnings and manage payout bank details.

## Production blockers

- Stripe test secret and publishable keys are not yet configured on the Render preview service. The staging mode flag is set, but checkout remains fail-closed until the required credentials and webhook signing secret are present.
- Accept the platform loss-liability terms and enable Radar for Platforms in the Stripe test-mode Dashboard before creating connected washer accounts. Then set STRIPE_CONNECT_ENABLED=true on the Render preview service; the API defaults to blocked until this owner approval gate is explicitly enabled.
- Verify delivery to the registered Stripe sandbox webhook endpoint; the sandbox account did not permit subscribing to transfer.reversal.failed.
- Complete at least one end-to-end Sandbox order with a customer, an assigned washer, a successful Checkout payment, webhook confirmation, the 80/20 earnings ledger, a Connect transfer, and refund/dispute reconciliation.
- Complete washer onboarding with an active stripe_transfers capability.
- Confirm the $25/$35/$45 tier mapping and the 80/20 testing rate before production; do not treat either as a permanent pricing decision without owner approval.
- Review and implement applicable tax treatment before any live checkout.
- Verify the Supabase project URL, Auth redirect/recovery settings, database migration state, RLS policies, and customer/provider/admin permissions for the intended Render environment.
- Create and verify a separate Render production service and production domain before directing live customer traffic to WashMate 2.0.

## Analytics setup

WashMate's website and Expo app include privacy-conscious PostHog instrumentation. Configure the same PostHog project token and host in the web and mobile environment variables to connect anonymous visits with authenticated Supabase user IDs. See the mobile README for the event list and privacy exclusions. Tracking is disabled until a project token is configured; session replay and autocapture are off.

The web application build is validated by the WashMate web validation GitHub Actions workflow. The mobile project is validated by the WashMate mobile validation workflow.

## Google Analytics

- Google Analytics 4 uses the existing WashMate GA4 property. Set NEXT_PUBLIC_GA_MEASUREMENT_ID to that property's Measurement ID (format G-XXXXXXXXXX) in the deployment environment.
- GA4 page views omit query strings to avoid collecting customer-entered booking data. Custom events share the privacy-filtered event taxonomy with PostHog.
- Do not put secrets or customer-identifying data in analytics event properties.
