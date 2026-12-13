-- ARCHIVED / SUPERSEDED — DO NOT APPLY.
-- This draft predates the dedicated WashMate marketplace foundation migration.
-- It uses an obsolete washer schema and role model. The active schema is maintained
-- in supabase/migrations/20261211010322_washmate_marketplace_foundation.sql and later migrations.

-- WashMate 2.0 initial Supabase schema.
-- Apply only to the dedicated WashMate Supabase project after it is connected.
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  phone text,
  role text not null default 'customer' check (role in ('customer','washer','admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.is_washmate_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at before update on public.profiles
for each row execute function public.set_updated_at();

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, phone)
  values (
    new.id,
    nullif(new.raw_user_meta_data ->> 'full_name', ''),
    nullif(new.raw_user_meta_data ->> 'phone', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_auth_user();

create table if not exists public.washer_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  city text not null,
  state text not null,
  zip_code text not null check (zip_code ~ '^[0-9]{5}$'),
  availability text not null,
  equipment jsonb not null default '{}'::jsonb,
  experience text,
  status text not null default 'pending' check (status in ('pending','reviewing','approved','rejected')),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists washer_applications_set_updated_at on public.washer_applications;
create trigger washer_applications_set_updated_at before update on public.washer_applications
for each row execute function public.set_updated_at();

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references auth.users(id),
  assigned_washer_id uuid references auth.users(id),
  status text not null default 'pending' check (status in ('pending','confirmed','assigned','picked_up','processing','ready','out_for_delivery','completed','cancelled')),
  service_type text not null check (service_type in ('wash-fold','bedding','bulky','mixed','special')),
  load_size text not null check (load_size in ('small','medium','large','extra-large')),
  pickup_contact_name text not null,
  pickup_email text not null,
  pickup_phone text not null,
  pickup_address_line1 text not null,
  pickup_address_line2 text,
  pickup_city text not null,
  pickup_state text not null,
  pickup_zip text not null check (pickup_zip ~ '^[0-9]{5}$'),
  pickup_notes text,
  laundry_notes text,
  scheduled_pickup_at timestamptz,
  quoted_amount_cents integer check (quoted_amount_cents is null or quoted_amount_cents >= 0),
  currency text not null default 'usd' check (currency = 'usd'),
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid','pending','paid','refunded','failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists orders_customer_created_idx on public.orders(customer_id, created_at desc);
create index if not exists orders_washer_status_idx on public.orders(assigned_washer_id, status);
create index if not exists orders_status_created_idx on public.orders(status, created_at);

drop trigger if exists orders_set_updated_at on public.orders;
create trigger orders_set_updated_at before update on public.orders
for each row execute function public.set_updated_at();

create table if not exists public.order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  actor_id uuid references auth.users(id),
  event_type text not null,
  description text,
  created_at timestamptz not null default now()
);
create index if not exists order_events_order_created_idx on public.order_events(order_id, created_at);

create table if not exists public.washer_training_modules (
  id uuid primary key default gen_random_uuid(),
  version text not null unique,
  title text not null,
  video_url text,
  quiz_pass_score integer not null default 5 check (quiz_pass_score between 1 and 6),
  active boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.washer_training_completions (
  id uuid primary key default gen_random_uuid(),
  washer_id uuid not null references auth.users(id) on delete cascade,
  module_id uuid not null references public.washer_training_modules(id),
  completed_at timestamptz not null default now(),
  score integer not null check (score between 0 and 6),
  passed boolean not null,
  unique (washer_id, module_id)
);

alter table public.profiles enable row level security;
alter table public.washer_applications enable row level security;
alter table public.orders enable row level security;
alter table public.order_events enable row level security;
alter table public.washer_training_modules enable row level security;
alter table public.washer_training_completions enable row level security;

drop policy if exists "profiles_read_self_or_admin" on public.profiles;
create policy "profiles_read_self_or_admin" on public.profiles for select
using (id = auth.uid() or public.is_washmate_admin());
drop policy if exists "profiles_update_self_or_admin" on public.profiles;
create policy "profiles_update_self_or_admin" on public.profiles for update
using (id = auth.uid() or public.is_washmate_admin())
with check (
  public.is_washmate_admin()
  or (id = auth.uid() and role = 'customer')
);

drop policy if exists "washer_application_insert_self" on public.washer_applications;
create policy "washer_application_insert_self" on public.washer_applications for insert
to authenticated with check (user_id = auth.uid() and status = 'pending');
drop policy if exists "washer_application_read_self_or_admin" on public.washer_applications;
create policy "washer_application_read_self_or_admin" on public.washer_applications for select
to authenticated using (user_id = auth.uid() or public.is_washmate_admin());

drop policy if exists "orders_insert_customer" on public.orders;
create policy "orders_insert_customer" on public.orders for insert
to authenticated with check (
  customer_id = auth.uid()
  and assigned_washer_id is null
  and status = 'pending'
  and payment_status = 'unpaid'
);
drop policy if exists "orders_read_participants_or_admin" on public.orders;
create policy "orders_read_participants_or_admin" on public.orders for select
to authenticated using (
  customer_id = auth.uid()
  or assigned_washer_id = auth.uid()
  or public.is_washmate_admin()
);

drop policy if exists "order_events_read_participants_or_admin" on public.order_events;
create policy "order_events_read_participants_or_admin" on public.order_events for select
to authenticated using (
  exists (
    select 1 from public.orders o
    where o.id = order_id
      and (o.customer_id = auth.uid() or o.assigned_washer_id = auth.uid() or public.is_washmate_admin())
  )
);

drop policy if exists "training_modules_read_authenticated" on public.washer_training_modules;
create policy "training_modules_read_authenticated" on public.washer_training_modules for select
to authenticated using (active = true or public.is_washmate_admin());

drop policy if exists "training_completions_read_self_or_admin" on public.washer_training_completions;
create policy "training_completions_read_self_or_admin" on public.washer_training_completions for select
to authenticated using (washer_id = auth.uid() or public.is_washmate_admin());

-- Completion writes, role changes, order assignment/status changes, and payment updates
-- are intentionally reserved for trusted server/admin workflows, not browser clients.
