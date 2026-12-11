-- WashMate dispatch matching, pickup batches, and customer pickup notifications.
-- Coordinates are populated by the trusted address-geocoding workflow; orders without
-- verified coordinates are deliberately excluded from washer matching.

create table public.provider_service_locations (
  provider_id uuid primary key references public.profiles(id) on delete cascade,
  address jsonb not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.provider_service_locations enable row level security;
grant select, insert, update on public.provider_service_locations to authenticated;
create policy "Providers manage their own service location"
  on public.provider_service_locations for all to authenticated
  using ((select auth.uid()) = provider_id and exists (
    select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'provider'
  ))
  with check ((select auth.uid()) = provider_id and exists (
    select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'provider'
  ));

create table public.dispatch_settings (
  singleton boolean primary key default true check (singleton),
  base_radius_miles numeric not null default 15 check (base_radius_miles = 15),
  expanded_radius_miles numeric not null default 30 check (expanded_radius_miles = 30),
  expansion_order_threshold integer not null default 8 check (expansion_order_threshold > 0),
  max_orders_per_batch integer not null default 5 check (max_orders_per_batch between 1 and 10),
  max_cluster_spread_miles numeric not null default 5 check (max_cluster_spread_miles > 0 and max_cluster_spread_miles <= 10),
  updated_at timestamptz not null default now()
);
insert into public.dispatch_settings(singleton) values (true);
alter table public.dispatch_settings enable row level security;
grant select on public.dispatch_settings to authenticated;
create policy "Authenticated users can read dispatch settings"
  on public.dispatch_settings for select to authenticated using (true);

create or replace function public.distance_miles(
  lat1 double precision, lon1 double precision,
  lat2 double precision, lon2 double precision
) returns double precision
language sql immutable strict parallel safe
set search_path = ''
as $$
  select 3958.7613 * acos(least(1.0, greatest(-1.0,
    sin(radians(lat1)) * sin(radians(lat2)) +
    cos(radians(lat1)) * cos(radians(lat2)) * cos(radians(lon2 - lon1))
  )));
$$;
grant execute on function public.distance_miles(double precision,double precision,double precision,double precision) to authenticated;

alter table public.orders alter column provider_id drop not null;
alter table public.orders
  add column pickup_latitude double precision,
  add column pickup_longitude double precision,
  add column pickup_batch_id uuid,
  add column pickup_window_start timestamptz,
  add column pickup_window_end timestamptz,
  add constraint orders_pickup_latitude_check check (pickup_latitude is null or pickup_latitude between -90 and 90),
  add constraint orders_pickup_longitude_check check (pickup_longitude is null or pickup_longitude between -180 and 180),
  add constraint orders_pickup_window_pair_check check (
    (pickup_window_start is null and pickup_window_end is null) or
    (pickup_window_start is not null and pickup_window_end = pickup_window_start + interval '1 hour')
  );

create table public.pickup_batches (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.profiles(id),
  status text not null default 'scheduled' check (status in ('scheduled','in_progress','completed','cancelled')),
  pickup_window_start timestamptz not null,
  pickup_window_end timestamptz not null,
  created_at timestamptz not null default now(),
  constraint pickup_batches_one_hour_window check (pickup_window_end = pickup_window_start + interval '1 hour')
);
alter table public.pickup_batches enable row level security;
grant select on public.pickup_batches to authenticated;
grant insert on public.pickup_batches to authenticated;
create policy "Providers can view their own pickup batches"
  on public.pickup_batches for select to authenticated using ((select auth.uid()) = provider_id);
create policy "Providers can create their own pickup batches"
  on public.pickup_batches for insert to authenticated with check (
    (select auth.uid()) = provider_id and exists (
      select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'provider'
    )
  );
alter table public.orders
  add constraint orders_pickup_batch_fk foreign key (pickup_batch_id) references public.pickup_batches(id);

create index provider_service_locations_coordinates_idx
  on public.provider_service_locations(provider_id, active);
create index orders_unclaimed_pickup_idx
  on public.orders(status, created_at)
  where provider_id is null and status = 'placed';
create index orders_pickup_batch_idx on public.orders(pickup_batch_id) where pickup_batch_id is not null;

create policy "Nearby approved providers can view eligible unclaimed orders"
  on public.orders for select to authenticated using (
    provider_id is null and status = 'placed'
    and pickup_latitude is not null and pickup_longitude is not null
    and exists (
      select 1
      from public.provider_service_locations loc
      join public.profiles p on p.id = loc.provider_id
      where loc.provider_id = (select auth.uid())
        and loc.active = true and p.role = 'provider'
        and public.distance_miles(loc.latitude, loc.longitude, pickup_latitude, pickup_longitude) <= 30
    )
  );

grant update (provider_id, status, pickup_batch_id, pickup_scheduled_at,
  pickup_window_start, pickup_window_end, updated_at) on public.orders to authenticated;
create policy "Approved providers can claim nearby unassigned orders"
  on public.orders for update to authenticated
  using (
    provider_id is null and status = 'placed'
    and pickup_latitude is not null and pickup_longitude is not null
    and exists (
      select 1 from public.provider_service_locations loc
      join public.profiles p on p.id = loc.provider_id
      where loc.provider_id = (select auth.uid()) and loc.active = true and p.role = 'provider'
        and public.distance_miles(loc.latitude, loc.longitude, pickup_latitude, pickup_longitude) <= 30
    )
  )
  with check (
    provider_id = (select auth.uid()) and status = 'pickup_scheduled'
    and pickup_batch_id is not null
    and pickup_window_start is not null
    and pickup_window_end = pickup_window_start + interval '1 hour'
  );

create or replace function public.available_pickup_orders()
returns table (
  order_id uuid, order_number bigint, pickup_address jsonb,
  distance_from_washer_miles double precision, effective_radius_miles numeric,
  cluster_key text, created_at timestamptz
)
language plpgsql stable
set search_path = ''
as $$
declare
  v_provider_id uuid := auth.uid();
  v_lat double precision;
  v_lon double precision;
  v_radius numeric;
  v_backlog integer;
  v_threshold integer;
  v_base numeric;
  v_expanded numeric;
begin
  if v_provider_id is null or not exists (
    select 1 from public.profiles p where p.id = v_provider_id and p.role = 'provider'
  ) then
    raise exception 'Only approved washers can view dispatch orders';
  end if;

  select latitude, longitude into v_lat, v_lon
  from public.provider_service_locations
  where provider_id = v_provider_id and active = true;
  if v_lat is null or v_lon is null then
    raise exception 'Add an active service address before viewing nearby orders';
  end if;

  select base_radius_miles, expanded_radius_miles, expansion_order_threshold
    into v_base, v_expanded, v_threshold
  from public.dispatch_settings where singleton = true;

  select count(*) into v_backlog
  from public.orders o
  where o.provider_id is null and o.status = 'placed'
    and o.pickup_latitude is not null and o.pickup_longitude is not null
    and public.distance_miles(v_lat, v_lon, o.pickup_latitude, o.pickup_longitude) <= v_base;

  v_radius := case when v_backlog >= v_threshold then v_expanded else v_base end;

  return query
  select o.id, o.order_number, o.pickup_address,
    public.distance_miles(v_lat, v_lon, o.pickup_latitude, o.pickup_longitude),
    v_radius,
    coalesce(nullif(o.pickup_address->>'postal_code',''), nullif(o.pickup_address->>'zip',''), 'Nearby'),
    o.created_at
  from public.orders o
  where o.provider_id is null and o.status = 'placed'
    and o.pickup_latitude is not null and o.pickup_longitude is not null
    and public.distance_miles(v_lat, v_lon, o.pickup_latitude, o.pickup_longitude) <= v_radius
  order by 4, o.created_at;
end;
$$;
revoke all on function public.available_pickup_orders() from public, anon;
grant execute on function public.available_pickup_orders() to authenticated;

create or replace function public.claim_pickup_batch(
  p_order_ids uuid[],
  p_window_start timestamptz
) returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_provider_id uuid := auth.uid();
  v_batch_id uuid;
  v_lat double precision;
  v_lon double precision;
  v_anchor_lat double precision;
  v_anchor_lon double precision;
  v_radius numeric;
  v_backlog integer;
  v_threshold integer;
  v_base numeric;
  v_expanded numeric;
  v_max_orders integer;
  v_cluster_spread numeric;
  v_count integer;
  v_distinct integer;
begin
  if v_provider_id is null or not exists (
    select 1 from public.profiles p where p.id = v_provider_id and p.role = 'provider'
  ) then raise exception 'Only approved washers can claim orders'; end if;

  if p_order_ids is null or cardinality(p_order_ids) < 1 then
    raise exception 'Select at least one order';
  end if;
  if cardinality(p_order_ids) <> (select count(distinct x) from unnest(p_order_ids) as x) then
    raise exception 'Duplicate order IDs are not allowed';
  end if;
  if p_window_start <= now() or p_window_start > now() + interval '7 days' then
    raise exception 'Choose a pickup window starting within the next seven days';
  end if;

  select latitude, longitude into v_lat, v_lon
  from public.provider_service_locations where provider_id = v_provider_id and active = true;
  if v_lat is null or v_lon is null then raise exception 'Add an active service address first'; end if;

  select base_radius_miles, expanded_radius_miles, expansion_order_threshold,
         max_orders_per_batch, max_cluster_spread_miles
    into v_base, v_expanded, v_threshold, v_max_orders, v_cluster_spread
  from public.dispatch_settings where singleton = true;
  if cardinality(p_order_ids) > v_max_orders then raise exception 'Too many orders in one pickup route'; end if;

  select count(*) into v_backlog from public.orders o
  where o.provider_id is null and o.status = 'placed'
    and o.pickup_latitude is not null and o.pickup_longitude is not null
    and public.distance_miles(v_lat, v_lon, o.pickup_latitude, o.pickup_longitude) <= v_base;
  v_radius := case when v_backlog >= v_threshold then v_expanded else v_base end;

  perform 1 from public.orders o
  where o.id = any(p_order_ids)
  order by o.id
  for update;

  select count(distinct o.id) into v_count
  from public.orders o
  where o.id = any(p_order_ids) and o.provider_id is null and o.status = 'placed'
    and o.pickup_latitude is not null and o.pickup_longitude is not null
    and public.distance_miles(v_lat, v_lon, o.pickup_latitude, o.pickup_longitude) <= v_radius;
  if v_count <> cardinality(p_order_ids) then
    raise exception 'One or more orders are no longer available or outside your current service radius';
  end if;

  select o.pickup_latitude, o.pickup_longitude into v_anchor_lat, v_anchor_lon
  from public.orders o where o.id = p_order_ids[1];

  select count(*) into v_count
  from public.orders o
  where o.id = any(p_order_ids)
    and public.distance_miles(v_anchor_lat, v_anchor_lon, o.pickup_latitude, o.pickup_longitude) <= v_cluster_spread;
  if v_count <> cardinality(p_order_ids) then
    raise exception 'Selected orders are too far apart to form one nearby pickup route';
  end if;

  insert into public.pickup_batches(provider_id, pickup_window_start, pickup_window_end)
  values (v_provider_id, p_window_start, p_window_start + interval '1 hour')
  returning id into v_batch_id;

  update public.orders o
  set provider_id = v_provider_id, status = 'pickup_scheduled',
      pickup_batch_id = v_batch_id, pickup_scheduled_at = p_window_start,
      pickup_window_start = p_window_start, pickup_window_end = p_window_start + interval '1 hour',
      updated_at = now()
  where o.id = any(p_order_ids) and o.provider_id is null and o.status = 'placed';

  get diagnostics v_distinct = row_count;
  if v_distinct <> cardinality(p_order_ids) then
    raise exception 'Could not claim every selected order; please refresh dispatch';
  end if;

  insert into public.order_events(order_id, actor_id, event_type, from_status, to_status, message, metadata)
  select o.id, v_provider_id, 'pickup_scheduled', 'placed', 'pickup_scheduled',
         'Washer claimed this order and set a one-hour pickup window',
         jsonb_build_object('pickup_batch_id', v_batch_id, 'pickup_window_start', p_window_start,
                            'pickup_window_end', p_window_start + interval '1 hour')
  from public.orders o where o.id = any(p_order_ids);

  return v_batch_id;
end;
$$;
revoke all on function public.claim_pickup_batch(uuid[],timestamptz) from public, anon;
grant execute on function public.claim_pickup_batch(uuid[],timestamptz) to authenticated;

create table public.customer_notifications (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.profiles(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  notification_type text not null,
  title text not null,
  message text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.customer_notifications enable row level security;
grant select on public.customer_notifications to authenticated;
grant update (read_at) on public.customer_notifications to authenticated;
create policy "Customers can read their own notifications"
  on public.customer_notifications for select to authenticated
  using ((select auth.uid()) = customer_id);
create policy "Customers can mark their own notifications read"
  on public.customer_notifications for update to authenticated
  using ((select auth.uid()) = customer_id)
  with check ((select auth.uid()) = customer_id);

create or replace function private.notify_customer_when_order_picked_up()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status is distinct from new.status and new.status = 'picked_up' then
    insert into public.customer_notifications(customer_id, order_id, notification_type, title, message)
    values (
      new.customer_id, new.id, 'order_picked_up', 'Your laundry has been picked up',
      'Your WashMate washer has marked your order as picked up.'
    );
  end if;
  return new;
end;
$$;
revoke all on function private.notify_customer_when_order_picked_up() from public, anon, authenticated;
create trigger notify_customer_on_order_picked_up
after update of status on public.orders
for each row execute function private.notify_customer_when_order_picked_up();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'customer_notifications'
     ) then
    alter publication supabase_realtime add table public.customer_notifications;
  end if;
end;
$$;
