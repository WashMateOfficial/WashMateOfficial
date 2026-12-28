-- WashMate contractor earnings ledger.
-- Additive migration: apply to preview/staging only after schema review.
-- No payout provider integration or live transfer is performed by this migration.

create table if not exists public.contractor_earnings (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  contractor_id uuid not null references public.profiles(id) on delete restrict,
  currency text not null default 'USD' check (currency = 'USD'),
  amount_cents integer not null check (amount_cents >= 0),
  status text not null default 'pending'
    check (status in ('pending','approved','scheduled','paid','failed','held','reversed')),
  pricing_version text not null,
  payout_batch_id uuid,
  payout_provider text,
  payout_reference text,
  approved_at timestamptz,
  scheduled_at timestamptz,
  paid_at timestamptz,
  failed_at timestamptz,
  held_reason text,
  adjustment_of uuid references public.contractor_earnings(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (order_id, contractor_id, adjustment_of)
);

create table if not exists public.contractor_payout_batches (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'draft'
    check (status in ('draft','approved','processing','completed','partially_failed','failed','cancelled')),
  payout_provider text,
  external_batch_reference text,
  total_amount_cents bigint not null default 0 check (total_amount_cents >= 0),
  currency text not null default 'USD' check (currency = 'USD'),
  created_by uuid references public.profiles(id) on delete set null,
  approved_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.contractor_earnings
  add constraint contractor_earnings_payout_batch_fk
  foreign key (payout_batch_id) references public.contractor_payout_batches(id) on delete restrict;

create table if not exists public.contractor_earning_events (
  id bigint generated always as identity primary key,
  earning_id uuid not null references public.contractor_earnings(id) on delete restrict,
  actor_id uuid references public.profiles(id) on delete set null,
  event_type text not null,
  from_status text,
  to_status text,
  amount_cents integer,
  reason text,
  provider_reference text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists contractor_earnings_contractor_status_idx
  on public.contractor_earnings(contractor_id, status, created_at desc);
create index if not exists contractor_earnings_order_idx
  on public.contractor_earnings(order_id);
create index if not exists contractor_earnings_batch_idx
  on public.contractor_earnings(payout_batch_id);
create index if not exists contractor_earning_events_earning_idx
  on public.contractor_earning_events(earning_id, created_at);

alter table public.contractor_earnings enable row level security;
alter table public.contractor_payout_batches enable row level security;
alter table public.contractor_earning_events enable row level security;

-- Contractors may read only their own earnings. No client role can write ledger,
-- batches, or audit events. All mutations must be performed by trusted server code.
drop policy if exists "Contractors read own earnings" on public.contractor_earnings;
create policy "Contractors read own earnings"
  on public.contractor_earnings for select to authenticated
  using (contractor_id = (select auth.uid()));

drop policy if exists "Contractors read own earning events" on public.contractor_earning_events;
create policy "Contractors read own earning events"
  on public.contractor_earning_events for select to authenticated
  using (
    exists (
      select 1 from public.contractor_earnings e
      where e.id = earning_id and e.contractor_id = (select auth.uid())
    )
  );

revoke all on public.contractor_earnings from anon, authenticated;
grant select on public.contractor_earnings to authenticated;
revoke insert, update, delete on public.contractor_earnings from anon, authenticated;

revoke all on public.contractor_payout_batches from anon, authenticated;
revoke all on public.contractor_earning_events from anon, authenticated;
grant select on public.contractor_earning_events to authenticated;
