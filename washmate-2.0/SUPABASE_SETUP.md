# Supabase setup — WashMate 2.0

## Decision
Supabase is the selected backend for the isolated WashMate 2.0 preview. Render remains the Next.js host. This does not authorize a production cutover or changes to the legacy WashMate site.

## Current repository work
- The initial SQL migration is in `supabase/migrations/202612110001_initial_marketplace_schema.sql`.
- It defines profiles, washer applications, customer orders, order events, training modules, and training completions.
- Row-level security is enabled. Browser users cannot assign washers, change order status, change payment status, or write training completion records.
- New auth users receive a customer profile by default. Washer role promotion and admin role assignment must be performed by trusted administrative workflows.

## Required account setup
1. Connect the Supabase integration in ChatGPT and select/create a dedicated WashMate 2.0 project.
2. Confirm the project is isolated from any unrelated or legacy application.
3. Apply the migration in this directory to that project.
4. Configure authentication providers and allowed redirect URLs for the Render preview domain.
5. Provide the project URL and publishable/anon key through the connected Supabase integration or Render environment settings. Never paste a service-role key into chat or commit any credentials.
6. Configure the Render service with `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Add a server-only service-role key only if a specific trusted server workflow requires it; prefer user-scoped access and RLS.
7. Test customer signup, session persistence, role boundaries, washer application submission, and order visibility before enabling real customer data.

## Important boundaries
- Do not expose a service-role key in any `NEXT_PUBLIC_*` variable.
- Do not enable public anonymous order insertion.
- Do not collect real customer or provider personal information until authentication, RLS, privacy policy, retention, backups, and operational access have been tested.
- Do not enable payment or provider payouts as part of this backend setup.
- Washer background checks require a separate compliant disclosure and authorization workflow; this schema does not initiate screening.
- Training completion must be written by a trusted server-side workflow after verified video progress and quiz grading. A browser client must not be allowed to mark itself complete.
- Admin access must be granted deliberately; never trust a user-editable metadata field for admin authorization.

## Next implementation sequence
1. Connect the Supabase project and apply the migration.
2. Add the Supabase SSR client and protected route/session handling to Next.js.
3. Wire authenticated customer booking and washer applications to server-validated writes.
4. Add admin-only assignment/status workflows and training enforcement.
5. Run security tests against RLS policies before pilot use.
