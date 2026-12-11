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
- The booking page is still a preview and does not persist an order or load details.
- Payment checkout and payouts are not enabled; a verified business-owned processor account is required.
- Final prices, fees, service rules, and coverage ZIP codes require owner approval.

## Safe implementation sequence

1. Keep the Render preview connected to the populated project above.
2. Confirm Supabase Auth email, redirect, and recovery settings.
3. Configure and verify the service catalog, provider applications, service areas, and capacity.
4. Implement authenticated booking requests and server-calculated quotes.
5. Add policy acceptance and Customer Service incident workflows after legal review.
6. Implement payment sandbox checkout and signed, idempotent webhooks only after the business payment account is verified.
7. Run RLS, role, pricing, order-state, and payment tests before launch.

Production DNS and the legacy production application remain unchanged unless a separate cutover is explicitly approved.
