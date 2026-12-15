create table if not exists public.square_commission_audit (
  id uuid primary key default gen_random_uuid(),
  previous_rate_bps integer not null,
  new_rate_bps integer not null,
  changed_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
alter table public.square_commission_audit enable row level security;
revoke all on public.square_commission_audit from public, anon, authenticated;
grant all on public.square_commission_audit to service_role;
