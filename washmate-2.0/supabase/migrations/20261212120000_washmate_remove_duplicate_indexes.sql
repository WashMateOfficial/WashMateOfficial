-- Remove two redundant indexes found by the Supabase database linter.
-- The retained indexes cover the exact same btree columns and sort order.
drop index if exists public.orders_customer_created_idx;
drop index if exists public.payments_order_idx;
