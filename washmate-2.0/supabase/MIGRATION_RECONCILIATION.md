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


## Pickup dispatch and receipt archive (2026-12-13)

- Existing washer dispatch matching remains active: verified paid orders in `placed` state are visible to approved nearby washers through `available_pickup_orders()`; washers claim a nearby batch and choose a one-hour pickup window.
- Added the operations queue at `/admin/dispatch`, restricted to profiles with the admin role. It lists paid/pending pickup requests, current assignment, pickup windows, customer contact details, and payment status.
- Added an order-status audit trigger writing order creation and status transitions to `order_events`.
- Applied `20261213070000_washmate_separate_digital_receipts` and `20261213071000_washmate_receipt_number_default`. Customer receipts are stored in `customer_receipts` and private bucket `washmate-customer-receipts`. WashMate-only financial copies are stored separately in `washmate_receipts` and private bucket `washmate-internal-records`. The internal table has no browser/mobile grants or policies; it is accessed by the server's service-role client only.
- Applied `20261213072000_washmate_order_status_audit` to preserve order creation and status transitions in the order event log.
- Successful Stripe webhook processing now creates both receipt copies idempotently and stores HTML receipt files. Customer downloads are served only after verifying the signed-in customer owns the receipt; internal copies are available only to administrators.
- Customer receipt page: `/account/receipts`. Internal archive: `/admin/receipts`.

The customer and internal receipt records are separate database tables and separate private storage buckets. Receipt generation is triggered only after Stripe reports a verified paid Checkout session.


## Customer pickup-window scheduling (2026-12-13)

- Added `20261213110000_washmate_customer_pickup_windows.sql` for customer-selected two-hour pickup windows, atomic capacity checks, 30-minute holds, and post-payment confirmation/release.
- Daily windows: 8–10 AM, 10 AM–12 PM, 12–2 PM, 2–4 PM, and 4–6 PM Central.
- The initial `max_bookings_per_window` setting is five. This is a configurable test default and requires owner confirmation before production rollout.
- Added a server-side helper that exposes only confirmed holds to eligible washers; the hold table remains inaccessible to customer browser roles.
- Washer dispatch continues to use a one-hour arrival window, constrained to fit within each customer's requested two-hour window.
- A successful Stripe payment after a hold expires is preserved as paid but flagged for operations review; it is not released to washer dispatch automatically.
- The isolated test project `tkjmgxiyajbioxgzjglp` has this schema installed with synthetic test data only. No production customer or financial rows were copied.
