create table if not exists public.square_checkout_sessions (
  token_hash text primary key,
  order_id uuid not null unique references public.orders(id) on delete cascade,
  customer_id uuid not null references public.profiles(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.square_checkout_sessions enable row level security;
revoke all on public.square_checkout_sessions from public, anon, authenticated;
grant all on public.square_checkout_sessions to service_role;
create index if not exists square_checkout_sessions_expiry_idx
  on public.square_checkout_sessions(expires_at) where used_at is null;
