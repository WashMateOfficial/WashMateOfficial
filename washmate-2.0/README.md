# WashMate 2.0

A clean, independently maintained rebuild of WashMate.

## Working principles

- The original `app-main` content is preserved on `archive/app-main-before-washmate-2.0-switch-2026-12-29`.
- The default `app-main` branch has been aligned to the reviewed WashMate 2.0 foundation commit. Continue product development on `washmate-2.0-foundation` and keep deployment changes reviewed.
- **Hosting target:** Vercel, using the `washmate-2.0` application directory.
- **Backend:** Use the verified non-production Supabase project for preview testing. Do not point preview at production data.
- **Payments:** Stripe Sandbox credentials only in preview. Never activate live charges or payouts as part of preview work.
- Never commit secrets, API keys, passwords, customer data, or provider identity documents.

## Product direction

WashMate is a two-sided laundry marketplace: customers place orders, independent laundry providers fulfill them, and WashMate earns configured service commissions.

A customer must not proceed to payment unless an eligible, verified, available washer can serve the requested location. Nationwide address entry does not bypass the requirement for a confirmed eligible washer.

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

**Intended paid-order lifecycle:**

1. Customer submits a booking request and confirms the full order total.
2. Successful Stripe payment is confirmed by the server/webhook before the order enters the washer claim queue.
3. Approved and eligible washers receive the dispatch broadcast; the first successful eligible claim wins.
4. The assigned washer completes the service and records completion.
5. After completion is confirmed and the required admin authorization is recorded, WashMate releases the washer transfer.

Do not describe the payment flow as formal escrow. The washer's 80% service share remains on hold until completion is confirmed. Distance fees and optional tips are separate washer pass-through amounts under the current staging model.

The staging compensation model currently documented in the application is 80% of the laundry service subtotal to the washer and 20% gross commission to WashMate. Treat the split and displayed pricing as staging configuration, not permanent commercial terms.

The current checkout implementation is staging-only: order creation calls the test-order Supabase RPC, sets the test classification, and the Stripe helper/session routes require sandbox credentials. Do not switch the environment to live or assume that changing keys enables production payments. A separate production order-creation path, production database migrations, and full end-to-end acceptance tests must be implemented and approved first. The current shared Stripe request helper also rejects live secret keys, while the admin transfer-release route only accepts non-test production charges; these two sides are not yet connected for live payouts. Do not work around this by weakening the sandbox guard or inserting live credentials.\n\nThe order creation flow currently stores zero tax and marks tax treatment as pending review. Do not enable live checkout until applicable tax treatment and collection are reviewed and implemented.

Do not promise automated post-pickup weight adjustments, recurring membership billing, or operational features beyond what is implemented and tested.

## Deployment configuration

The intended source is repository `WashMateOfficial/WashMateOfficial`, branch `washmate-2.0-foundation`, with **Root Directory** set to `washmate-2.0`.

- Preserve the existing Vercel project and its domain configuration while replacing the old Git source, if Vercel permits the existing project to be relinked.
- Vercel's GitHub App must be authorized for the `WashMateOfficial/WashMateOfficial` repository.
- Explicitly set the Vercel production branch to `washmate-2.0-foundation`. The default `app-main` branch currently points to the same reviewed commit, but future development remains on `washmate-2.0-foundation`.
- Use the Next.js framework preset and the app directory's own `package.json`; do not run the root pnpm workspace install.
- Leave the Next.js output directory at its default.
- Configure only the verified preview Supabase project and Stripe Sandbox credentials.
- Set `NEXT_PUBLIC_SITE_URL` to the exact preview deployment origin.
- Do not attach `washloop.net`, change DNS, or redirect the legacy site until preview acceptance and separate launch approval.
- Do not deploy the production target or activate live payments until Vercel billing is renewed, preview acceptance is complete, and the owner explicitly approves launch.

The app directory currently has no committed npm or pnpm lockfile. Validate package installation and a clean production build, then commit a deterministic app lockfile before production deployment.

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

The GitHub scheduled dispatch fanout is intentionally paused until the Vercel preview URL and worker secret are configured. The workflow can be run manually after those two GitHub Actions settings are populated.

Never place secret values in source control or expose them through `NEXT_PUBLIC_*` variables. Do not configure live Stripe credentials in preview.

## Stripe payment and payout acceptance

- Verify a customer cannot enter the washer queue before a successful payment is confirmed.
- Verify only eligible, approved washers can claim paid orders, with a single-winner claim.
- Verify optional tips and distance fees are fully attributed to washer earnings.
- Verify webhook signatures, payment reconciliation, and idempotency.
- Verify the washer's 80% service share remains held until completion is confirmed and admin release is authorized.
- Test refunds, disputes, transfer reversals, and payout retry behavior in sandbox.

## Production blockers

- Authorize Vercel's GitHub App for the official repository and link the existing project to the correct source, or use a temporary preview project if relinking is not supported.
- Set Vercel's production branch to `washmate-2.0-foundation` and root directory to `washmate-2.0`.
- Renew/resolve Vercel billing before production deployment.
- Verify the intended preview Supabase project and its Auth, RLS, and migration state.
- Implement and stage a separate production order-creation/payment path; current checkout and Stripe helpers are deliberately sandbox-only.
- Reconcile the production Supabase schema with the newer staging schema through reviewed migrations; do not point the app at the older production candidate as-is.
- Complete a clean Vercel preview build and deployment.
- Complete end-to-end customer, washer, and admin acceptance tests.
- Verify saved payment method behavior, payment-before-dispatch, order status progression, and completion-gated transfers.
- Confirm service eligibility, verified washer availability, pricing, and tax treatment.
- Complete security and legal review.
- Obtain separate approval before live payment activation, production deployment, DNS/domain changes, or production database changes.

## Analytics

WashMate includes privacy-conscious analytics instrumentation. Configure analytics only after reviewing preview privacy settings. Do not put secrets or customer-identifying data in analytics event properties. Page views and custom events must not include customer-entered booking details.

The web application build is validated by the WashMate web validation GitHub Actions workflow. The mobile project is validated by the WashMate mobile validation workflow.
