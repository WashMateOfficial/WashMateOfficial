-- Provider-neutral Square references for the WashMate 2.0 order checkout.
alter table public.payments
  add column if not exists square_order_id text unique,
  add column if not exists square_payment_link_id text unique,
  add column if not exists square_payment_link_url text,
  add column if not exists square_payment_id text unique;

create table if not exists public.square_webhook_events (
  id uuid primary key default gen_random_uuid(),
  square_event_id text not null unique,
  event_type text not null,
  processing_status text not null default 'received'
    check (processing_status in ('received','processing','processed','failed')),
  processed_at timestamptz,
  error_message text,
  received_at timestamptz not null default now()
);

alter table public.square_webhook_events enable row level security;
revoke all on public.square_webhook_events from anon, authenticated;
