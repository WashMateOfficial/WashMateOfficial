# Supabase setup — WashMate 2.0

## Intended backend

The previously identified populated WashMate backend is:

- **Project name:** Washmate
- **Project ref:** `nloqshcqimmcxobrmepo`
- **Region:** `us-west-2`

A separate project named `washmate56@gmail.com's Project` with ref `tkjmgxiyajbioxgzjglp` was previously identified as an isolated test project. Confirm the current project status and intended environment in Supabase before running migrations or connecting Render. Never point a production service at an isolated test database or vice versa.

## Application architecture

- Customer, washer, and admin authentication: Supabase Auth.
- Application data and authorization: Supabase Postgres with Row Level Security.
- Customer checkout and washer-connected payment processing: Square.
- Payment confirmation, refunds, disputes, and OAuth revocation: signed Square webhooks.
- Hosting target: Render. The currently audited Render service is a preview service, not a verified production service.

Clerk and Stripe instructions in older project notes are obsolete for this WashMate 2.0 branch. Do not configure Clerk or Stripe as prerequisites for this implementation unless the owner explicitly changes the architecture.

## Environment variables

The Render preview has been observed with variable names for the Supabase URL and anon key. Verify the values in Render without copying secrets into chat or source control:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`

The URL must point to the intended Supabase project. Use a publishable/anon key in browser code. The service-role key, if required by server-side admin operations, must remain server-only and must never use a `NEXT_PUBLIC_*` name.

Square configuration is separate from Supabase. The preview uses Square Sandbox and requires the server-only application credentials, OAuth callback, webhook signature key, webhook notification URL, token encryption key, and `SQUARE_LIVE_CHECKOUT_ENABLED=false`. See `.env.example` and the root README. Never paste secret values into a repository, issue, PR, or chat.

## Database migration safety

The repository now contains a substantial sequence of versioned marketplace, dispatch, Square checkout, accounting, review, and launch-pricing migrations. The migration files in GitHub do not prove which migrations have been applied to a particular Supabase project.

Before applying any migration:

1. Confirm the exact Supabase project ref and whether it is preview/test or production.
2. Inspect that project's migration history and current schema.
3. Check whether the migration is already applied.
4. Review the SQL for destructive operations, data changes, security-definer functions, grants, RLS policy changes, and payment/accounting effects.
5. Apply additive migrations to the isolated preview/test database first.
6. Verify the resulting schema, RLS policies, and role behavior before considering production.

Do not reapply initial schema migrations or run the full migration directory blindly. Do not modify production data or apply production migrations as part of a preview fix.

## Security requirements

- Keep RLS enabled on every exposed table.
- Authorization must use trusted database role data, not user-editable auth metadata.
- Never expose the service-role key in browser or mobile code.
- Financial tables and webhook records must remain inaccessible to browser roles.
- Admin workflows must enforce admin authorization in database policy/function logic.
- Do not permit anonymous customer order insertion.
- Validate customer, provider, and admin access with separate test accounts.
- Preserve the broadcast dispatch policy: notify every approved washer; the first successful claim wins; reveal the full pickup address only to the assigned washer.
- Keep Square webhook signature verification and event idempotency enabled.

## Launch blockers to verify

- Confirm the current Supabase Auth email, redirect, recovery, and leaked-password protection settings.
- Confirm the intended Render preview points to the correct isolated test database.
- Confirm service catalog entries, provider services, approved washers, service areas, and operating capacity in the intended test database.
- Verify the migration history against the current repository; do not infer completion from migration files alone.
- The booking page and checkout database function currently calculate $2.79/lb with a $35 minimum plus a $5.99 pickup/delivery fee. This conflicts with the owner's previously approved $25/$35/$45 tiered pricing. Do not enable checkout until the owner confirms how each tier maps to a load and the UI, database calculation, payment amount, and washer accounting are updated together.
- The order creation function currently stores zero tax and marks tax treatment as `tax_configuration_pending_review`. Do not enable live checkout until applicable tax treatment and collection are reviewed and implemented.
- Verify Square Sandbox OAuth, payment capture, signed webhook, refund, dispute, and seller proceeds reconciliation with a test washer.
- Verify RLS and role separation using customer, washer, and admin accounts before real customer data is accepted.

## Safe rollout sequence

1. Keep preview/test Supabase credentials separate from any production credentials.
2. Confirm Supabase Auth settings and the correct project ref in Render.
3. Verify migration state and apply only reviewed, missing migrations to the preview/test database.
4. Verify service catalog, provider applications, coverage, and capacity in the test environment.
5. Confirm the exact owner-approved pricing tier mapping and update the estimate and server-side calculation consistently.
6. Review tax treatment and implement tax calculation/collection before any live payment.
7. Test Square Sandbox OAuth, checkout, webhook idempotency, receipt records, refunds, and washer seller proceeds.
8. Run RLS, role, pricing, order-state, and payment integration tests.
9. Create a separate Render production service with separately verified production environment variables and domain.
10. Obtain explicit production cutover approval before changing customer traffic or applying production database migrations.

Production DNS, the legacy Vercel application, production payment credentials, and production database records remain unchanged during preview development.
