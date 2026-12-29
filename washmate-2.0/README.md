# WashMate 2.0

A clean, independently maintained rebuild of WashMate.

## Working principles

- Preserve the legacy application while the replacement is developed.
- Keep new work on reviewed branches until reviewed and explicitly approved.
- **Hosting target:** Vercel, using the `washmate-2.0` application directory.
- **Backend:** Existing WashMate Supabase backend, with a separately verified non-production project for preview testing.
- **Payments:** Stripe Sandbox credentials only in preview. Never activate live charges or payouts as part of preview work.
- Never commit secrets, API keys, passwords, customer data, or provider identity documents.

## Product direction

WashMate is a two-sided laundry marketplace: customers place orders, independent laundry providers fulfill them, and WashMate earns configured service commissions.

The initial intended market and exact service coverage must be confirmed in the application configuration before accepting orders. A customer must not proceed to payment unless an eligible, verified, available washer can serve the requested location.

## Run locally

Requirements: Node.js 22 or later and npm.

```bash
cd washmate-2.0
npm install
npm run dev
```

Open http://localhost:3000.

## Current application capabilities

The application includes a responsive Next.js customer experience, Supabase authentication and database integration, customer booking and estimate flow, washer dispatch/claim, Stripe Checkout, signed Stripe webhook reconciliation, Stripe Connect recipient onboarding, an admin payout release control, and an Expo customer-app foundation.

The intended order lifecycle is: customer submits a booking request; approved washers receive the dispatch broadcast; the first eligible washer to claim is assigned; the customer can then complete checkout. Payment and order progression must be verified end to end in the preview environment before customer launch.

The staging compensation model currently documented in the application is 80% of the laundry service subtotal to the washer and 20% gross commission to WashMate. Distance fees and optional tips are handled as separate washer pass-through amounts. The washer's 80% service share must remain on hold until order completion is confirmed. Treat the current split and displayed pricing as staging configuration, not permanent commercial terms.

The order creation flow currently stores zero tax and marks tax treatment as pending review. Do not enable live checkout until applicable tax treatment and collection are reviewed and implemented.

Do not promise automated post-pickup weight adjustments, recurring membership billing, or operational features beyond what is implemented and tested.

## Deployment configuration

The new Vercel project has not yet been created because the existing Vercel team billing issue must first be resolved.

When creating the project:

- Connect repository `WashMateOfficial/WashMateOfficial`.
- Set **Root Directory** to `washmate-2.0`.
- Use the Next.js framework preset.
- Use the app directory's own `package.json`; do not run the root pnpm workspace install.
- Leave the Next.js output directory at its default.
- Configure only the verified preview Supabase project and Stripe Sandbox credentials.
- Set `NEXT_PUBLIC_SITE_URL` to the exact preview deployment origin.
- Do not attach `washloop.net`, change DNS, or redirect the legacy site until preview acceptance and separate approval.

The app directory currently has no committed npm or pnpm lockfile. Validate package installation and a clean production build before deployment; do not change dependency versions solely to prepare hosting.

## Required preview variables

The exact required variables depend on the enabled routes. Review `.env.example` and the server code before configuring the Vercel preview.

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (server-only)
- `STRIPE_ENVIRONMENT=sandbox`
- `STRIPE_SECRET_KEY` (test key only)
- `STRIPE_WEBHOOK_SECRET` (test webhook secret)
- `STRIPE_CONNECT_WEBHOOK_SECRET` (test Connect webhook secret)
- `NEXT_PUBLIC_SITE_URL` (preview origin)
- `RESEND_API_KEY` (server-only, if email delivery is enabled)
- `DISPATCH_WORKER_SECRET` (server-only, if dispatch worker routes are enabled)

Never place secret values in source control or expose them through `NEXT_PUBLIC_*` variables. Do not configure live Stripe credentials in preview.

## Stripe payment and payout acceptance

- A customer submits a booking request; payment must not be collected at that initial step.
- Approved washers receive the dispatch broadcast; the first successful eligible claim wins.
- Customer checkout is available only after a washer has been assigned.
- Checkout may offer optional tips; verify the full tip is attributed to washer earnings.
- Verify the platform charge, payment status, webhook reconciliation, and customer order progression in Stripe Sandbox.
- Washer transfers must remain delayed until order completion is confirmed and the required admin release is authorized.
- Verify the 80% service share, distance-fee pass-through, and tip pass-through separately.
- Test refunds, disputes, transfer reversals, and idempotency in sandbox.

## Production blockers

- Resolve the Vercel team billing issue and create the separate Vercel project.
- Verify the intended preview Supabase project and its Auth, RLS, and migration state.
- Complete a clean Vercel preview build and deployment.
- Complete end-to-end customer, washer, and admin acceptance tests.
- Verify saved payment method behavior and order status progression after successful payment.
- Confirm service eligibility, verified washer availability, pricing, and tax treatment.
- Complete security and legal review.
- Obtain separate approval before live payment activation, production deployment, DNS/domain changes, or production database changes.

## Analytics

WashMate includes privacy-conscious analytics instrumentation. Configure analytics only after reviewing preview privacy settings. Do not put secrets or customer-identifying data in analytics event properties. Page views and custom events must not include customer-entered booking details.

The web application build is validated by the WashMate web validation GitHub Actions workflow. The mobile project is validated by the WashMate mobile validation workflow.
