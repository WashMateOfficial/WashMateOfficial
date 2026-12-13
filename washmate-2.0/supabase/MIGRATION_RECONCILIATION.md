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

This migration is committed to the repair branch for review. It has not been applied to the connected database.
