-- Square seller-connected payouts. Applied to the WashMate Sandbox project first.
-- Historical Stripe identifiers and payment rows are intentionally retained.
create table if not exists public.square_seller_connections (
  provider_id uuid primary key references public.profiles(id) on delete cascade,
  merchant_id text not null,
  location_id text not null,
  access_token_ciphertext text not null,
  refresh_token_ciphertext text not null,
  token_expires_at timestamptz not null,
  scopes text[] not null default '{}',
  connection_status text not null default 'active' check (connection_status in ('active','reauthorization_required','revoked')),
  connected_at timestamptz not null default now(),
  last_refreshed_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.square_seller_connections enable row level security;
revoke all on public.square_seller_connections from public, anon, authenticated;
grant all on public.square_seller_connections to service_role;

create table if not exists public.square_oauth_states (
  state_hash text primary key,
  provider_id uuid not null references public.profiles(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.square_oauth_states enable row level security;
revoke all on public.square_oauth_states from public, anon, authenticated;
grant all on public.square_oauth_states to service_role;

create table if not exists public.square_commission_settings (
  singleton boolean primary key default true check (singleton),
  commission_rate_bps integer not null default 2000 check (commission_rate_bps between 0 and 9000),
  version integer not null default 1,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);
alter table public.square_commission_settings enable row level security;
revoke all on public.square_commission_settings from public, anon, authenticated;
grant all on public.square_commission_settings to service_role;
insert into public.square_commission_settings(singleton,commission_rate_bps)
values(true,2000) on conflict(singleton) do nothing;

create table if not exists public.square_payment_events (
  event_id text primary key,
  event_type text not null,
  merchant_id text,
  payment_id text,
  processed_at timestamptz not null default now()
);
alter table public.square_payment_events enable row level security;
revoke all on public.square_payment_events from public, anon, authenticated;
grant all on public.square_payment_events to service_role;

alter table public.orders
  add column if not exists commission_rate_bps integer not null default 2000 check (commission_rate_bps between 0 and 9000),
  add column if not exists commission_cents integer not null default 0 check (commission_cents >= 0),
  add column if not exists washer_share_cents integer not null default 0 check (washer_share_cents >= 0),
  add column if not exists provider_assigned_at timestamptz;

alter table public.payments
  add column if not exists square_merchant_id text,
  add column if not exists square_location_id text,
  add column if not exists square_application_fee_cents integer not null default 0 check (square_application_fee_cents >= 0),
  add column if not exists square_processing_fee_cents integer,
  add column if not exists square_seller_proceeds_cents integer,
  add column if not exists square_refund_id text;

create index if not exists square_seller_connections_status_idx
  on public.square_seller_connections(connection_status, provider_id);
create index if not exists square_oauth_states_expiry_idx
  on public.square_oauth_states(expires_at) where used_at is null;
create index if not exists orders_provider_pickup_date_idx
  on public.orders(provider_id, requested_pickup_window_start)
  where provider_id is not null and status not in ('cancelled','refunded');

create or replace function public.wm_reserve_square_washer(p_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_provider_id uuid;
  v_rate integer;
  v_commission integer;
begin
  if (select auth.jwt() ->> 'role') <> 'service_role' then
    raise exception 'Trusted server role required';
  end if;
  select * into v_order from public.orders where id=p_order_id for update;
  if not found or v_order.status <> 'pending_payment' then
    raise exception 'Pending payment order not found';
  end if;
  if v_order.pickup_latitude is null or v_order.pickup_longitude is null
     or v_order.requested_pickup_window_start is null then
    raise exception 'Verified pickup coordinates and time are required';
  end if;
  perform pg_advisory_xact_lock(hashtext(v_order.requested_pickup_window_start::date::text));
  select commission_rate_bps into v_rate
  from public.square_commission_settings where singleton=true;
  v_rate := coalesce(v_rate,2000);

  select p.id into v_provider_id
  from public.profiles p
  join public.washer_applications wa on wa.user_id=p.id
  join public.provider_service_locations psl on psl.provider_id=p.id
  join public.square_seller_connections sc on sc.provider_id=p.id
  where p.role='provider'
    and wa.application_status='approved'
    and wa.screening_status='clear'
    and wa.authorized_at is not null
    and wa.authorization_revoked_at is null
    and psl.active=true and psl.is_online=true
    and sc.connection_status='active'
    and sc.merchant_id is not null and sc.location_id is not null
    and (3958.8 * acos(least(1.0,greatest(-1.0,
      sin(radians(v_order.pickup_latitude)) * sin(radians(psl.latitude)) +
      cos(radians(v_order.pickup_latitude)) * cos(radians(psl.latitude)) *
      cos(radians(psl.longitude - v_order.pickup_longitude))
    )))) <= 30
    and (
      select count(*) from public.orders active_orders
      where active_orders.provider_id=p.id
        and active_orders.status not in ('cancelled','refunded')
        and active_orders.requested_pickup_window_start::date=v_order.requested_pickup_window_start::date
    ) < 5
  order by 3958.8 * acos(least(1.0,greatest(-1.0,
      sin(radians(v_order.pickup_latitude)) * sin(radians(psl.latitude)) +
      cos(radians(v_order.pickup_latitude)) * cos(radians(psl.latitude)) *
      cos(radians(psl.longitude - v_order.pickup_longitude))
    ))), p.id
  for update of psl skip locked
  limit 1;

  if v_provider_id is null then
    raise exception 'No approved, online Square-connected washer is available for this pickup window';
  end if;
  v_commission := round(v_order.subtotal_cents::numeric * v_rate / 10000)::integer;
  update public.orders
  set provider_id=v_provider_id, commission_rate_bps=v_rate,
      commission_cents=v_commission, washer_share_cents=subtotal_cents-v_commission,
      provider_assigned_at=now(), updated_at=now()
  where id=p_order_id;
  update public.payments
  set provider_id=v_provider_id, payment_provider='square',
      platform_fee_cents=v_commission, square_application_fee_cents=v_commission,
      updated_at=now()
  where order_id=p_order_id and status='pending';
  return v_provider_id;
end;
$$;
revoke all on function public.wm_reserve_square_washer(uuid) from public, anon, authenticated;
grant execute on function public.wm_reserve_square_washer(uuid) to service_role;
