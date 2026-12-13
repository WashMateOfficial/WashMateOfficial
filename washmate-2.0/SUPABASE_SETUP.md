# Supabase setup — WashMate 2.0

## Correct project

The populated WashMate backend is the Supabase project:

- **Project name:** Washmate
- **Project ref:** `nloqshcqimmcxobrmepo`
- **Region:** us-west-2
- **Status at last check:** ACTIVE_HEALTHY

A separate project named `washmate56@gmail.com's Project` with ref `tkjmgxiyajbioxgzjglp` was empty at the last audit. Do not point the WashMate preview at that empty project.

## Current verified state

The populated project already contains the WashMate marketplace schema, including profiles, customer addresses, provider applications, services, provider services, ZIP coverage, orders, order events, payment records, dispatch, notifications, washer equipment, laundromat partners, and laundromat access. The project migration history contained the 14 marketplace/dispatch migrations from this repository, plus the latest admin-RPC hardening migration.

Do not reapply the initial schema migrations. Keep future schema changes additive and versioned in `supabase/migrations`.

The Render preview has environment-variable names configured for:
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`

The values are not displayed in this document. Verify in Render that the URL points to the project ref above. Use a publishable/anon key only in the browser; never expose a service-role or secret key in a `NEXT_PUBLIC_*` variable.

## Security requirements

- Enable leaked-password protection in Supabase Auth.
- Keep RLS enabled on every exposed table.
- Authorization must use trusted database role data, not user-editable auth metadata.
- Never expose the service-role key in browser code.
- Financial tables and webhook records must remain inaccessible to browser roles.
- Admin workflows must enforce admin authorization in database policy/function logic.
- Do not permit anonymous customer order insertion.
- Test customer, provider, and admin access with separate accounts before real customer data is accepted.

## Current launch blockers

- No active service catalog entries or provider services were present at the last audit.
- No approved provider applications were present at the last audit.
- The customer booking flow now creates a pending order and payment record on the backend and requests a two-hour pickup window; customer-facing end-to-end testing is not yet complete.
- Stripe Checkout integration and signed webhook handling are restored in the feature branch. Test-mode keys and a signed webhook must be configured on the isolated test service; no live customer payment flow or provider payout flow is verified.
- Final prices, fees, service rules, and coverage ZIP codes require owner approval.

## Safe implementation sequence

1. Keep production and test Supabase credentials separate; use the isolated test project for checkout and scheduling tests.
2. Confirm Supabase Auth email, redirect, recovery, and leaked-password settings.
3. Configure and verify the service catalog, provider applications, service areas, and operational capacity.
4. Test customer booking, two-hour pickup selection, atomic 30-minute holds, and washer one-hour dispatch windows in the isolated test environment.
5. Verify Stripe test-mode checkout, signed/idempotent webhooks, receipt generation, expiry, and late-payment manual review.
6. Confirm final capacity, pricing, service rules, and coverage with the owner before production rollout.
7. Run RLS, role, pricing, order-state, and payment tests before launch.

Production DNS and the legacy production application remain unchanged unless a separate cutover is explicitly approved.


## Isolated scheduling test database (2026-12-13)

- Supabase project ref: `tkjmgxiyajbioxgzjglp` (US West, active and healthy).
- The application schema was reconstructed from production catalog definitions only. No customer, order, payment, provider, or receipt records were copied.
- Customer pickup choices are five daily two-hour windows from 8 AM to 6 PM in `America/Chicago`.
- A selected window is held for 30 minutes during checkout. The Stripe Checkout Session is configured to expire shortly after the hold; a paid event after the hold expires is flagged for operations review and excluded from washer dispatch.
- Washer dispatch retains its existing one-hour pickup window and must fit inside the customer's requested two-hour window.
- The initial capacity is five bookings per two-hour window and is configurable. Confirm the real operating capacity before applying this migration to production.
- Do not point live customer traffic or production payment credentials at this test project.
