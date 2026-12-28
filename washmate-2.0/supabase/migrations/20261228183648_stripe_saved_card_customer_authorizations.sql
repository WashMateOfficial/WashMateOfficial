-- Staging-only saved-card support for customer-confirmed WashMate payments.
-- Stripe stores all card credentials. WashMate stores only Stripe references and
-- display metadata; every charge remains on-session and requires exact-total consent.

create table if not exists public.stripe_customers (
  customer_id uuid primary key references public.profiles(id) on delete cascade,
  stripe_customer_id text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.stripe_payment_methods (
  stripe_payment_method_id text primary key,
  customer_id uuid not null references public.profiles(id) on delete cascade,
  brand text not null,
  last4 char(4) not null,
  exp_month smallint not null check (exp_month between 1 and 12),
  exp_year smallint not null check (exp_year >= 2024),
  is_default boolean not null default false,
  consent_version text not null,
  consented_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (customer_id, stripe_payment_method_id)
);

create unique index if not exists stripe_payment_methods_one_default_per_customer
  on public.stripe_payment_methods(customer_id) where is_default = true;

create table if not exists public.stripe_payment_authorizations (
  authorization_id uuid primary key,
  order_id uuid not null references public.orders(id) on delete restrict,
  payment_id uuid not null references public.payments(id) on delete restrict,
  customer_id uuid not null references public.profiles(id) on delete restrict,
  stripe_payment_method_id text not null references public.stripe_payment_methods(stripe_payment_method_id) on delete restrict,
  amount_cents integer not null check (amount_cents > 0),
  tip_cents integer not null default 0 check (tip_cents >= 0),
  currency text not null default 'usd' check (lower(currency) = 'usd'),
  authorization_version text not null,
  authorized_at timestamptz not null,
  stripe_payment_intent_id text unique,
  status text not null default 'created'
    check (status in ('created','requires_action','processing','succeeded','failed')),
  is_test boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists stripe_payment_authorizations_order_created_idx
  on public.stripe_payment_authorizations(order_id, created_at desc);
create index if not exists stripe_payment_methods_customer_default_idx
  on public.stripe_payment_methods(customer_id, is_default);

alter table public.stripe_customers enable row level security;
alter table public.stripe_payment_methods enable row level security;
alter table public.stripe_payment_authorizations enable row level security;

revoke all on public.stripe_customers, public.stripe_payment_methods, public.stripe_payment_authorizations
  from public, anon, authenticated;
grant all on public.stripe_customers, public.stripe_payment_methods, public.stripe_payment_authorizations
  to service_role;

comment on table public.stripe_customers is 'Server-only mapping of WashMate customer profiles to Stripe Customers. Never expose through client APIs.';
comment on table public.stripe_payment_methods is 'Server-only tokenized Stripe card references and display metadata. No PAN or CVC is stored.';
comment on table public.stripe_payment_authorizations is 'Append-only customer exact-total authorization records for saved-card PaymentIntents.';
