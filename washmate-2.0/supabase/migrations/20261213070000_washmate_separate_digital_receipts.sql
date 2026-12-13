-- Separate customer-facing receipts from WashMate's private financial archive.
-- Receipt files are stored in separate private Storage buckets.
create sequence if not exists public.washmate_receipt_number_seq start 100001;

create table if not exists public.customer_receipts (
  id uuid primary key default gen_random_uuid(),
  receipt_number bigint not null unique default nextval('public.washmate_receipt_number_seq'),
  order_id uuid not null unique references public.orders(id),
  payment_id uuid not null unique references public.payments(id),
  customer_id uuid not null references public.profiles(id),
  amount_cents integer not null check (amount_cents >= 0),
  tax_cents integer not null default 0 check (tax_cents >= 0),
  currency text not null default 'usd',
  receipt_snapshot jsonb not null,
  storage_path text,
  issued_at timestamptz not null default now()
);
alter table public.customer_receipts enable row level security;
grant select on public.customer_receipts to authenticated;
create policy "Customers can read their own receipts"
  on public.customer_receipts for select to authenticated
  using ((select auth.uid()) = customer_id);

create table if not exists public.washmate_receipts (
  id uuid primary key default gen_random_uuid(),
  receipt_number bigint not null unique default nextval('public.washmate_receipt_number_seq'),
  order_id uuid not null unique references public.orders(id),
  payment_id uuid not null unique references public.payments(id),
  customer_id uuid not null references public.profiles(id),
  amount_cents integer not null check (amount_cents >= 0),
  tax_cents integer not null default 0 check (tax_cents >= 0),
  currency text not null default 'usd',
  receipt_snapshot jsonb not null,
  stripe_event_id text not null,
  stripe_payment_intent_id text,
  stripe_checkout_session_id text not null,
  storage_path text,
  issued_at timestamptz not null default now()
);
alter table public.washmate_receipts enable row level security;
-- No browser/mobile grants or RLS policies: WashMate's internal archive is service-role only.
revoke all on public.washmate_receipts from public, anon, authenticated;
grant all on public.washmate_receipts to service_role;

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values
  ('washmate-customer-receipts','washmate-customer-receipts',false,5242880,array['text/html','application/pdf']),
  ('washmate-internal-records','washmate-internal-records',false,5242880,array['text/html','application/pdf'])
on conflict (id) do update set public=false,file_size_limit=5242880,allowed_mime_types=excluded.allowed_mime_types;

revoke all on sequence public.washmate_receipt_number_seq from public, anon, authenticated;
grant usage, select on sequence public.washmate_receipt_number_seq to service_role;
