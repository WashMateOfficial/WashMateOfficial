# Supabase migration reconciliation

This note records migration-history drift found during the WashMate audit on 2026-12-12.

## Observed state

The connected Supabase project reports 19 applied migration records. The current GitHub branch contains 15 SQL migration files under `washmate-2.0/supabase/migrations`.

Four migration files present in the live history were not present in the repository at audit time:

- `20261211091849_washmate_checkout_payment_support`
- `20261211092034_washmate_secure_checkout_foundation`
- `20261211092138_enforce_service_area_at_checkout`
- `20261211092935_record_checkout_tax_amounts`

There is also a timestamp mismatch for the admin RPC / foreign-key-index migration. GitHub contains `20261211014000_washmate_admin_rpc_invoker_and_fk_indexes.sql`; the connected database records `20261211023124_washmate_admin_rpc_invoker_and_fk_indexes`.

## Handling

Do not replay these migrations or create guessed historical replacements against the connected database. The live checkout functions and tables currently exist, and replaying partial or reconstructed DDL could alter production behavior. Recover the original SQL from a database backup or the original authoring environment, compare it with the live schema, and then restore the exact source files to version control without reapplying them.

## Current remediation file

`20261212120000_washmate_remove_duplicate_indexes.sql` removes only the duplicate pairs confirmed by `pg_indexes`:

- Keep `orders_customer_created_at_idx`; remove the identical `orders_customer_created_idx`.
- Keep `payments_order_id_idx`; remove the identical `payments_order_idx`.

This migration was applied successfully to the connected database on 2026-12-13. The duplicate-index advisory cleared after the migration.


## Deployment follow-up (2026-12-13)

- Render preview build for commit `00cc3ca479a389e686afe6605d0e3f7c151312b1` completed successfully and is live.
- The application changes through commit `964c44807cc2bf9ec23c9e40d3383d6d8bac75a3` include the map effect cleanup, preview test-mode-only Stripe guard, and special-load checkout guard. Commit `1ff07b62e8749682c91dbb326457b5dc8e89609b` adds dependency audit enforcement.
- `next` is pinned to the patched 15.5.29 release and npm overrides `postcss` to `^8.5.35`. The npm audit step reported zero vulnerabilities after the override; the workflow now fails on moderate-or-higher advisories.
- Render still reports commit `00cc3ca479a389e686afe6605d0e3f7c151312b1` as live. The latest source changes must be deployed and the Render commit rechecked before treating the preview as current.


## Checkout RPC hardening (2026-12-13)

The forward migration `20261213053000_washmate_lock_checkout_rpcs_to_service_role.sql` was applied successfully. The old customer-callable checkout RPC signatures were dropped and replaced with service-role-only functions. The web server authenticates the customer using the anon-key client, then invokes these RPCs using the server-only `SUPABASE_SERVICE_ROLE_KEY` and passes the verified customer UUID. Both functions independently require the `service_role` JWT role, and grants were verified as `postgres` plus `service_role` only. This also prevents customers from bypassing the web server's geocoding/service-area verification by calling the public RPC directly.

The Supabase security advisor no longer reports the two SECURITY DEFINER functions as callable by authenticated users. RLS-enabled payment/webhook/provider-account tables without client policies remain intentionally inaccessible to browser/mobile roles; server-side webhook operations use the service role.

## Remaining security item

Supabase Auth leaked-password protection remains disabled. Enable it in the Supabase Auth password/security settings before opening customer registration broadly.
