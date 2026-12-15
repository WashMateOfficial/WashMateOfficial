create table if not exists public.square_refunds (
  square_refund_id text primary key,
  refund_request_id uuid references public.refund_requests(id),
  payment_id uuid not null references public.payments(id),
  order_id uuid not null references public.orders(id),
  amount_cents integer not null check (amount_cents > 0),
  app_fee_refunded_cents integer not null default 0 check (app_fee_refunded_cents >= 0),
  status text not null,
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.square_refunds enable row level security;
revoke all on public.square_refunds from public, anon, authenticated;
grant all on public.square_refunds to service_role;
create index if not exists square_refunds_payment_idx on public.square_refunds(payment_id,status);

create table if not exists public.square_disputes (
  dispute_id text primary key,
  payment_id uuid not null references public.payments(id),
  order_id uuid not null references public.orders(id),
  merchant_id text,
  reason text,
  state text not null,
  amount_cents integer not null default 0,
  due_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.square_disputes enable row level security;
revoke all on public.square_disputes from public, anon, authenticated;
grant all on public.square_disputes to service_role;
create index if not exists square_disputes_payment_idx on public.square_disputes(payment_id,state);
