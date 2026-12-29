# Supabase setup — WashMate 2.0

## Intended backend

WashMate 2.0 uses Supabase for:

- PostgreSQL application data.
- Supabase Auth for customer, washer, and admin authentication.
- Row Level Security (RLS) and database-side authorization.
- Server-side operations that require privileged database access.

The project has previously identified a populated WashMate Supabase project (`nloqshcqimmcxobrmepo`) and a separate isolated test project (`tkjmgxiyajbioxgzjglp`). These references are historical configuration notes, not proof of current project status. Before configuring Vercel or running database work, verify the exact project name, reference, owner, and intended environment in the Supabase dashboard. Never point a preview deployment at production data by assumption.

## Application and hosting

- Application: Next.js 15 App Router in `washmate-2.0`.
- Hosting target: a new Vercel project, not yet created.
- Vercel application root: `washmate-2.0`.
- Authentication and database: Supabase.
- Payments in preview: Stripe Sandbox only.
- Intended future customer domain: `washloop.net`; do not attach or change DNS during preparation.

The app directory contains its own `package.json`. The repository root is a separate pnpm workspace with a root install guard. Configure Vercel to use the app directory as its Root Directory so the root workspace install script is not invoked.

## Environment variables

Configure values in the Vercel project only after the correct preview Supabase project is confirmed. Do not paste secret values into chat, commit them, or include them in logs.

Client-visible configuration:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` (or the appropriate Supabase publishable key supported by the project)

Server-only configuration, as required by the code paths being enabled:

- `SUPABASE_SERVICE_ROLE_KEY`
- `STRIPE_SECRET_KEY` — test-mode key only in preview.
- `STRIPE_WEBHOOK_SECRET` — test webhook signing secret.
- `STRIPE_CONNECT_WEBHOOK_SECRET` — test Connect webhook signing secret.
- `RESEND_API_KEY`
- `DISPATCH_WORKER_SECRET`

Other public configuration may include:

- `NEXT_PUBLIC_SITE_URL` — use the exact Vercel preview origin during preview testing; use `https://washloop.net` only after an approved domain cutover.
- `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` — only if the current UI requires it; use a test-mode publishable key.
- Analytics identifiers, if analytics are intentionally enabled for the preview.

Never expose the service-role key, Stripe secret keys, webhook signing secrets, Resend API keys, or dispatch secrets through a `NEXT_PUBLIC_*` variable. Keep live Stripe credentials out of preview.

## Database migration safety

The repository contains versioned SQL migrations, but their presence in GitHub does not prove that they have been applied to any particular Supabase project.

Before applying a migration:

1. Confirm the exact Supabase project reference and whether it is isolated preview/test or production.
2. Inspect that project's migration history and current schema.
3. Compare the recorded history with the repository; investigate missing historical migration files rather than recreating or guessing their SQL.
4. Review the SQL for destructive operations, data changes, security-definer functions, grants, RLS policy changes, and payment/accounting effects.
5. Apply only reviewed, necessary migrations to the isolated preview/test project first.
6. Verify schema, RLS policies, and role behavior after application.

Do not replay the full migration directory blindly. Do not change production records or apply production migrations as part of deployment preparation.

## Security requirements

- Keep RLS enabled on every exposed table.
- Enforce authorization using trusted server/database role data, not user-editable auth metadata.
- Never expose the service-role key in browser or mobile code.
- Keep financial tables and webhook records inaccessible to browser roles.
- Enforce admin actions in server and database authorization logic.
- Do not allow anonymous customer order insertion.
- Test customer, washer, and admin permissions with separate accounts.
- Preserve the dispatch privacy rule: approved washers may receive the dispatch notification, the first successful claim wins, and the full pickup address is visible only to the assigned washer and authorized admins.
- Verify signed webhook requests and event idempotency before enabling payment-related preview tests.

## Preview acceptance checklist

- Confirm Supabase Auth email confirmation, redirect, password recovery, and leaked-password protection settings.
- Confirm Vercel preview environment variables point to the intended non-production Supabase project.
- Confirm the service catalog, washer approvals, service coverage, availability, and capacity in the test environment.
- Verify that an eligible verified/available washer is required before the customer can proceed to payment.
- Test customer booking, washer claim, customer checkout, saved payment method behavior, webhook reconciliation, and order status progression using Stripe Sandbox.
- Verify that the washer's 80% service share is not transferred until order completion is confirmed; validate distance-fee and tip pass-through accounting separately.
- Verify refund, dispute, and audit behavior in sandbox.
- Review pricing and tax handling before any live checkout.
- Confirm no live payment key or production customer data is used in preview.

## Safe rollout sequence

1. Resolve Vercel team billing so a separate project can be created.
2. Create the Vercel project connected to `WashMateOfficial/WashMateOfficial`, using `washmate-2.0` as its Root Directory.
3. Configure only verified preview Supabase credentials and Stripe Sandbox secrets.
4. Deploy a private preview and complete authentication, RLS, booking, dispatch, payment, and order-progression acceptance tests.
5. Attach `washloop.net` only after preview acceptance and separate owner approval.
6. Perform a production readiness review, including production Supabase credentials, live payment authorization, legal/tax review, and rollback planning.
7. Obtain explicit approval before production deployment, DNS changes, production database migrations, or enabling live payments and payouts.
