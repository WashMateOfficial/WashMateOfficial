-- WashMate Stripe Connect onboarding metadata.
-- Apply only to the TEST Supabase project before deploying the test branch.
alter table public.washer_applications
  add column if not exists stripe_connected_account_id text,
  add column if not exists stripe_connect_status text not null default 'not_started',
  add column if not exists stripe_connect_details_submitted boolean not null default false,
  add column if not exists stripe_connect_payouts_enabled boolean not null default false,
  add column if not exists stripe_connect_synced_at timestamptz;

alter table public.washer_applications
  drop constraint if exists washer_applications_stripe_connect_status_check;

alter table public.washer_applications
  add constraint washer_applications_stripe_connect_status_check
  check (stripe_connect_status in ('not_started','onboarding','review','ready','restricted'));

create unique index if not exists washer_applications_stripe_connected_account_id_uidx
  on public.washer_applications (stripe_connected_account_id)
  where stripe_connected_account_id is not null;
