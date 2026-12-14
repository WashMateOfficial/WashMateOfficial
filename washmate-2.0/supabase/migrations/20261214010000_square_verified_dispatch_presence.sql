-- Require a verified Square payment and a confirmed customer pickup reservation
-- before an order can enter or be claimed from washer dispatch.
-- Add an explicit washer online/offline switch while preserving current active
-- service locations as online when this migration is first applied.

alter table public.provider_service_locations
  add column if not exists is_online boolean not null default true;

comment on column public.provider_service_locations.is_online is
  'Washer dispatch presence. Online washers can see and claim eligible nearby orders.';

create or replace function public.wm_get_washer_dispatch_availability()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_provider_id uuid := auth.uid();
  v_online boolean;
begin
  if v_provider_id is null or not exists (
    select 1 from public.profiles p
    where p.id = v_provider_id and p.role = 'provider'
  ) then
    raise exception 'Only approved washers can view dispatch availability';
  end if;

  select l.is_online into v_online
  from public.provider_service_locations l
  where l.provider_id = v_provider_id and l.active = true;

  if not found then
    raise exception 'Add an active service address before going online';
  end if;

  return coalesce(v_online, false);
end;
$$;

create or replace function public.wm_set_washer_dispatch_availability(p_is_online boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_provider_id uuid := auth.uid();
begin
  if v_provider_id is null or not exists (
    select 1 from public.profiles p
    where p.id = v_provider_id and p.role = 'provider'
  ) then
    raise exception 'Only approved washers can change dispatch availability';
  end if;

  update public.provider_service_locations
  set is_online = p_is_online, updated_at = now()
  where provider_id = v_provider_id and active = true;

  if not found then
    raise exception 'Add an active service address before changing availability';
  end if;

  return p_is_online;
end;
$$;

revoke all on function public.wm_get_washer_dispatch_availability() from public, anon;
revoke all on function public.wm_set_washer_dispatch_availability(boolean) from public, anon;
grant execute on function public.wm_get_washer_dispatch_availability() to authenticated;
grant execute on function public.wm_set_washer_dispatch_availability(boolean) to authenticated;

create or replace function public.wm_reserve_paid_order_pickup_window(
  p_order_id uuid,
  p_customer_id uuid,
  p_pickup_date date,
  p_window_start time without time zone
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_capacity integer;
  v_active_count integer;
  v_window_end time := p_window_start + interval '2 hours';
  v_start_at timestamptz;
  v_end_at timestamptz;
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_existing public.pickup_window_holds%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Trusted server role required';
  end if;
  if p_order_id is null or p_customer_id is null or p_pickup_date is null then
    raise exception 'Order, customer, and pickup date are required';
  end if;
  if p_pickup_date < v_today or p_pickup_date > v_today + 7 then
    raise exception 'Choose a pickup date within the next 7 days';
  end if;
  if p_window_start not in (time '08:00',time '10:00',time '12:00',time '14:00',time '16:00') then
    raise exception 'Choose one of the available two-hour pickup windows';
  end if;

  v_start_at := (p_pickup_date + p_window_start) at time zone 'America/Chicago';
  v_end_at := (p_pickup_date + v_window_end) at time zone 'America/Chicago';
  if v_start_at <= now() then
    raise exception 'That pickup window has already started';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_pickup_date::text || '|' || p_window_start::text));

  perform 1
  from public.orders o
  join public.payments p on p.order_id = o.id
  where o.id = p_order_id
    and o.customer_id = p_customer_id
    and o.status in ('pending_payment','placed')
    and o.provider_id is null
    and p.status = 'succeeded'
    and p.payment_provider = 'square'
    and p.square_payment_id is not null
  for update of o;
  if not found then
    raise exception 'A verified Square payment is required before choosing a pickup time';
  end if;

  select * into v_existing
  from public.pickup_window_holds
  where order_id = p_order_id and customer_id = p_customer_id
  for update;

  if found and v_existing.status = 'confirmed' then
    if v_existing.pickup_date = p_pickup_date and v_existing.window_start = p_window_start then
      return jsonb_build_object('status','confirmed','pickup_date',v_existing.pickup_date,'window_start',v_existing.window_start,'window_end',v_existing.window_end);
    end if;
    raise exception 'This order already has a confirmed pickup time. Contact WashMate to change it.';
  elsif found then
    raise exception 'This order has an existing pickup reservation that needs staff review';
  end if;

  update public.pickup_window_holds
  set status = 'expired', updated_at = now()
  where pickup_date = p_pickup_date
    and window_start = p_window_start
    and status = 'held'
    and expires_at <= now();

  select s.max_bookings_per_window into v_capacity
  from public.pickup_window_settings s
  where s.singleton = true;
  if v_capacity is null then
    raise exception 'Pickup scheduling is not configured';
  end if;

  select count(*) into v_active_count
  from public.pickup_window_holds h
  where h.pickup_date = p_pickup_date
    and h.window_start = p_window_start
    and (h.status = 'confirmed' or (h.status = 'held' and h.expires_at > now()));
  if v_active_count >= v_capacity then
    raise exception 'That pickup window has just filled. Please choose another available time';
  end if;

  insert into public.pickup_window_holds(
    order_id,customer_id,pickup_date,window_start,window_end,timezone,status,expires_at,confirmed_at
  ) values (
    p_order_id,p_customer_id,p_pickup_date,p_window_start,v_window_end,
    'America/Chicago','confirmed',now(),now()
  );

  update public.orders
  set requested_pickup_window_start = v_start_at,
      requested_pickup_window_end = v_end_at,
      status = 'placed',
      updated_at = now()
  where id = p_order_id
    and customer_id = p_customer_id
    and status = 'pending_payment';

  return jsonb_build_object('status','confirmed','pickup_date',p_pickup_date,'window_start',p_window_start,'window_end',v_window_end);
end;
$$;

create or replace function public.available_pickup_orders()
returns table(
  order_id uuid,
  order_number bigint,
  pickup_address jsonb,
  distance_from_washer_miles double precision,
  effective_radius_miles numeric,
  cluster_key text,
  created_at timestamptz
)
language plpgsql
stable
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

  select l.latitude, l.longitude into v_lat, v_lon
  from public.provider_service_locations l
  where l.provider_id = v_provider_id and l.active = true and l.is_online = true;
  if v_lat is null or v_lon is null then
    raise exception 'Go online and add an active service address to view nearby orders';
  end if;

  select d.base_radius_miles, d.expanded_radius_miles, d.expansion_order_threshold
  into v_base, v_expanded, v_threshold
  from public.dispatch_settings d where d.singleton = true;

  select count(*) into v_backlog
  from public.orders o
  where o.provider_id is null
    and o.status = 'placed'
    and o.pickup_latitude is not null
    and o.pickup_longitude is not null
    and public.distance_miles(v_lat, v_lon, o.pickup_latitude, o.pickup_longitude) <= v_base
    and o.requested_pickup_window_start is not null
    and o.requested_pickup_window_end is not null
    and exists (
      select 1 from public.pickup_window_holds h
      where h.order_id = o.id and h.status = 'confirmed'
    )
    and exists (
      select 1 from public.payments p
      where p.order_id = o.id and p.payment_provider = 'square'
        and p.status = 'succeeded' and p.square_payment_id is not null
    );
  v_radius := case when v_backlog >= v_threshold then v_expanded else v_base end;

  return query
  select o.id, o.order_number, o.pickup_address,
    public.distance_miles(v_lat, v_lon, o.pickup_latitude, o.pickup_longitude),
    v_radius,
    coalesce(nullif(o.pickup_address->>'postal_code',''), nullif(o.pickup_address->>'zip',''), 'Nearby'),
    o.created_at
  from public.orders o
  where o.provider_id is null
    and o.status = 'placed'
    and o.pickup_latitude is not null
    and o.pickup_longitude is not null
    and public.distance_miles(v_lat, v_lon, o.pickup_latitude, o.pickup_longitude) <= v_radius
    and o.requested_pickup_window_start is not null
    and o.requested_pickup_window_end is not null
    and exists (
      select 1 from public.pickup_window_holds h
      where h.order_id = o.id and h.status = 'confirmed'
    )
    and exists (
      select 1 from public.payments p
      where p.order_id = o.id and p.payment_provider = 'square'
        and p.status = 'succeeded' and p.square_payment_id is not null
    )
    and private.provider_can_handle_order(v_provider_id, o.id)
  order by 4, o.created_at;
end;
$$;

create or replace function private.claim_pickup_batch_impl(
  p_order_ids uuid[],
  p_window_start timestamptz
)
returns uuid
language plpgsql
security definer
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
  v_updated integer;
begin
  if v_provider_id is null or not exists (
    select 1 from public.profiles p where p.id = v_provider_id and p.role = 'provider'
  ) then
    raise exception 'Only approved washers can claim orders';
  end if;
  if p_order_ids is null or cardinality(p_order_ids) < 1 then
    raise exception 'Select at least one order';
  end if;
  if cardinality(p_order_ids) <> (select count(distinct x) from unnest(p_order_ids) as x) then
    raise exception 'Duplicate order IDs are not allowed';
  end if;
  if p_window_start <= now() or p_window_start > now() + interval '7 days' then
    raise exception 'Choose a pickup window starting within the next seven days';
  end if;

  select l.latitude, l.longitude into v_lat, v_lon
  from public.provider_service_locations l
  where l.provider_id = v_provider_id and l.active = true and l.is_online = true;
  if v_lat is null or v_lon is null then
    raise exception 'Go online and add an active service address before claiming orders';
  end if;

  select d.base_radius_miles, d.expanded_radius_miles, d.expansion_order_threshold,
    d.max_orders_per_batch, d.max_cluster_spread_miles
  into v_base, v_expanded, v_threshold, v_max_orders, v_cluster_spread
  from public.dispatch_settings d where d.singleton = true;
  if cardinality(p_order_ids) > v_max_orders then
    raise exception 'Too many orders in one pickup route';
  end if;

  select count(*) into v_backlog
  from public.orders o
  where o.provider_id is null and o.status = 'placed'
    and o.pickup_latitude is not null and o.pickup_longitude is not null
    and public.distance_miles(v_lat, v_lon, o.pickup_latitude, o.pickup_longitude) <= v_base
    and o.requested_pickup_window_start is not null
    and o.requested_pickup_window_end is not null
    and exists (select 1 from public.pickup_window_holds h where h.order_id=o.id and h.status='confirmed')
    and exists (select 1 from public.payments p where p.order_id=o.id and p.payment_provider='square' and p.status='succeeded' and p.square_payment_id is not null);
  v_radius := case when v_backlog >= v_threshold then v_expanded else v_base end;

  perform 1 from public.orders o
  where o.id = any(p_order_ids)
  order by o.id
  for update;

  select count(distinct o.id) into v_count
  from public.orders o
  where o.id = any(p_order_ids)
    and o.provider_id is null
    and o.status = 'placed'
    and o.pickup_latitude is not null
    and o.pickup_longitude is not null
    and public.distance_miles(v_lat, v_lon, o.pickup_latitude, o.pickup_longitude) <= v_radius
    and o.requested_pickup_window_start is not null
    and o.requested_pickup_window_end is not null
    and p_window_start >= o.requested_pickup_window_start
    and p_window_start + interval '1 hour' <= o.requested_pickup_window_end
    and exists (select 1 from public.pickup_window_holds h where h.order_id=o.id and h.status='confirmed')
    and exists (select 1 from public.payments p where p.order_id=o.id and p.payment_provider='square' and p.status='succeeded' and p.square_payment_id is not null)
    and private.provider_can_handle_order(v_provider_id, o.id);
  if v_count <> cardinality(p_order_ids) then
    raise exception 'One or more orders are not paid, lack a confirmed pickup time, are already claimed, outside your service radius, or require a larger washer';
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
  set provider_id = v_provider_id,
      status = 'pickup_scheduled',
      pickup_batch_id = v_batch_id,
      pickup_scheduled_at = p_window_start,
      pickup_window_start = p_window_start,
      pickup_window_end = p_window_start + interval '1 hour',
      updated_at = now()
  where o.id = any(p_order_ids)
    and o.provider_id is null
    and o.status = 'placed'
    and o.requested_pickup_window_start is not null
    and o.requested_pickup_window_end is not null
    and p_window_start >= o.requested_pickup_window_start
    and p_window_start + interval '1 hour' <= o.requested_pickup_window_end
    and exists (select 1 from public.pickup_window_holds h where h.order_id=o.id and h.status='confirmed')
    and exists (select 1 from public.payments p where p.order_id=o.id and p.payment_provider='square' and p.status='succeeded' and p.square_payment_id is not null);
  get diagnostics v_updated = row_count;
  if v_updated <> cardinality(p_order_ids) then
    raise exception 'Could not claim every selected order; please refresh dispatch';
  end if;

  return v_batch_id;
end;
$$;

revoke all on function public.wm_reserve_paid_order_pickup_window(uuid,uuid,date,time without time zone) from public, anon, authenticated;
grant execute on function public.wm_reserve_paid_order_pickup_window(uuid,uuid,date,time without time zone) to service_role;
