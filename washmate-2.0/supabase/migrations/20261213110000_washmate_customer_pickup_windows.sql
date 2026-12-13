-- Customer-facing two-hour pickup reservations and short-lived Stripe checkout holds.
-- This migration preserves the existing one-hour washer assignment model.

alter table public.orders
  add column if not exists requested_pickup_window_start timestamptz,
  add column if not exists requested_pickup_window_end timestamptz;

create table if not exists public.pickup_window_settings (
  singleton boolean primary key default true check (singleton),
  timezone text not null default 'America/Chicago' check (timezone = 'America/Chicago'),
  max_bookings_per_window integer not null default 5 check (max_bookings_per_window between 1 and 50),
  hold_minutes integer not null default 30 check (hold_minutes = 30),
  updated_at timestamptz not null default now()
);

create table if not exists public.pickup_window_holds (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  customer_id uuid not null references public.profiles(id) on delete cascade,
  pickup_date date not null,
  window_start time not null,
  window_end time not null,
  timezone text not null default 'America/Chicago' check (timezone = 'America/Chicago'),
  status text not null default 'held' check (status in ('held','confirmed','released','expired','manual_review')),
  expires_at timestamptz not null,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pickup_window_holds_two_hour_slot check (
    window_end = window_start + interval '2 hours'
    and window_start in (time '08:00',time '10:00',time '12:00',time '14:00',time '16:00')
  )
);

insert into public.pickup_window_settings(singleton) values (true)
on conflict (singleton) do nothing;

alter table public.pickup_window_settings enable row level security;
alter table public.pickup_window_holds enable row level security;
revoke all on public.pickup_window_settings, public.pickup_window_holds from public, anon, authenticated;
grant all on public.pickup_window_settings, public.pickup_window_holds to service_role;

create index if not exists pickup_window_holds_capacity_idx
  on public.pickup_window_holds(pickup_date,window_start,status,expires_at);
create index if not exists pickup_window_holds_expiry_idx
  on public.pickup_window_holds(expires_at) where status='held';

CREATE OR REPLACE FUNCTION public.wm_get_pickup_window_availability(p_pickup_date date)
 RETURNS TABLE(window_start time without time zone, window_end time without time zone, remaining_capacity integer, available boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_capacity integer;
begin
  if p_pickup_date is null then raise exception 'Pickup date is required'; end if;
  select max_bookings_per_window into v_capacity
  from public.pickup_window_settings where singleton = true;
  if v_capacity is null then raise exception 'Pickup scheduling is not configured'; end if;

  update public.pickup_window_holds
  set status='expired',updated_at=now()
  where pickup_date=p_pickup_date and status='held' and expires_at<=now();

  return query
  with slots(start_at,end_at) as (
    values
      (time '08:00',time '10:00'),
      (time '10:00',time '12:00'),
      (time '12:00',time '14:00'),
      (time '14:00',time '16:00'),
      (time '16:00',time '18:00')
  )
  select s.start_at,s.end_at,
    greatest(v_capacity-coalesce(h.used_count,0),0),
    p_pickup_date >= (now() at time zone 'America/Chicago')::date
      and ((p_pickup_date+s.start_at) at time zone 'America/Chicago') > now()
      and coalesce(h.used_count,0) < v_capacity
  from slots s
  left join lateral (
    select count(*)::integer used_count
    from public.pickup_window_holds ph
    where ph.pickup_date=p_pickup_date and ph.window_start=s.start_at
      and (ph.status='confirmed' or (ph.status='held' and ph.expires_at>now()))
  ) h on true
  order by s.start_at;
end;
$function$;


CREATE OR REPLACE FUNCTION public.wm_create_checkout_order_with_pickup(p_customer_id uuid, p_service_type text, p_bag_count integer, p_bag_fill text, p_contact jsonb, p_pickup_address jsonb, p_estimated_latitude double precision, p_estimated_longitude double precision, p_pickup_notes text, p_laundry_notes text, p_includes_bedding boolean, p_includes_comforter boolean, p_pickup_date date, p_window_start time without time zone)
 RETURNS TABLE(order_id uuid, payment_id uuid, order_number bigint, amount_cents integer, estimated_weight_lbs numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_order record;
  v_capacity integer;
  v_hold_minutes integer;
  v_active_count integer;
  v_window_end time := p_window_start + interval '2 hours';
  v_window_start_at timestamptz;
  v_window_end_at timestamptz;
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    raise exception 'Trusted server role required';
  end if;
  if p_pickup_date is null or p_pickup_date < (now() at time zone 'America/Chicago')::date then
    raise exception 'Choose today or a future pickup date';
  end if;
  if p_window_start not in (time '08:00',time '10:00',time '12:00',time '14:00',time '16:00') then
    raise exception 'Choose one of the available two-hour pickup windows';
  end if;

  v_window_start_at := (p_pickup_date + p_window_start) at time zone 'America/Chicago';
  v_window_end_at := (p_pickup_date + v_window_end) at time zone 'America/Chicago';
  if v_window_start_at <= now() then raise exception 'That pickup window has already started'; end if;

  perform pg_advisory_xact_lock(hashtext(p_pickup_date::text || '|' || p_window_start::text));

  update public.pickup_window_holds
  set status='expired',updated_at=now()
  where pickup_date=p_pickup_date and window_start=p_window_start
    and status='held' and expires_at<=now();

  select max_bookings_per_window,hold_minutes into v_capacity,v_hold_minutes
  from public.pickup_window_settings where singleton=true;
  if v_capacity is null then raise exception 'Pickup scheduling is not configured'; end if;

  select count(*) into v_active_count
  from public.pickup_window_holds
  where pickup_date=p_pickup_date and window_start=p_window_start
    and (status='confirmed' or (status='held' and expires_at>now()));
  if v_active_count >= v_capacity then
    raise exception 'That pickup window has just filled. Please choose another time';
  end if;

  select * into v_order
  from public.wm_create_checkout_order(
    p_customer_id,p_service_type,p_bag_count,p_bag_fill,p_contact,p_pickup_address,
    p_estimated_latitude,p_estimated_longitude,p_pickup_notes,p_laundry_notes,
    p_includes_bedding,p_includes_comforter
  );

  insert into public.pickup_window_holds(
    order_id,customer_id,pickup_date,window_start,window_end,timezone,status,expires_at
  ) values (
    v_order.order_id,p_customer_id,p_pickup_date,p_window_start,v_window_end,
    'America/Chicago','held',now()+make_interval(mins=>v_hold_minutes)
  );

  update public.orders
  set requested_pickup_window_start=v_window_start_at,
      requested_pickup_window_end=v_window_end_at,
      updated_at=now()
  where id=v_order.order_id;

  return query select v_order.order_id,v_order.payment_id,v_order.order_number,
    v_order.amount_cents,v_order.estimated_weight_lbs;
end;
$function$;


CREATE OR REPLACE FUNCTION public.wm_confirm_pickup_window_hold(p_order_id uuid, p_customer_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_status text;
begin
  if coalesce(auth.role(),'') <> 'service_role' then raise exception 'Trusted server role required'; end if;
  update public.pickup_window_holds
  set status=case
      when status='confirmed' then 'confirmed'
      when status='held' and expires_at>now() then 'confirmed'
      else 'manual_review'
    end,
    confirmed_at=case
      when status='confirmed' then confirmed_at
      when status='held' and expires_at>now() then now()
      else confirmed_at
    end,
    updated_at=now()
  where order_id=p_order_id and customer_id=p_customer_id
  returning status into v_status;
  if not found then raise exception 'Pickup window hold was not found for this order'; end if;
  return v_status;
end;
$function$;


CREATE OR REPLACE FUNCTION public.wm_release_pickup_window_hold(p_order_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_updated integer;
begin
  if coalesce(auth.role(),'') <> 'service_role' then raise exception 'Trusted server role required'; end if;
  update public.pickup_window_holds
  set status=case when expires_at<=now() then 'expired' else 'released' end,
      updated_at=now()
  where order_id=p_order_id and status='held';
  get diagnostics v_updated=row_count;
  return v_updated=1;
end;
$function$;


revoke all on function public.wm_get_pickup_window_availability(date) from public, anon, authenticated;
grant execute on function public.wm_get_pickup_window_availability(date) to service_role;
revoke all on function public.wm_create_checkout_order_with_pickup(uuid,text,integer,text,jsonb,jsonb,double precision,double precision,text,text,boolean,boolean,date,time) from public, anon, authenticated;
grant execute on function public.wm_create_checkout_order_with_pickup(uuid,text,integer,text,jsonb,jsonb,double precision,double precision,text,text,boolean,boolean,date,time) to service_role;
revoke all on function public.wm_confirm_pickup_window_hold(uuid,uuid) from public, anon, authenticated;
grant execute on function public.wm_confirm_pickup_window_hold(uuid,uuid) to service_role;
revoke all on function public.wm_release_pickup_window_hold(uuid) from public, anon, authenticated;
grant execute on function public.wm_release_pickup_window_hold(uuid) to service_role;

CREATE OR REPLACE FUNCTION private.order_has_confirmed_pickup_hold(p_order_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null or not private.provider_can_handle_order(auth.uid(), p_order_id) then
    return false;
  end if;
  return exists (
    select 1 from public.pickup_window_holds h
    where h.order_id = p_order_id and h.status = 'confirmed'
  );
end;
$function$;

REVOKE ALL ON FUNCTION private.order_has_confirmed_pickup_hold(uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.order_has_confirmed_pickup_hold(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.available_pickup_orders()
 RETURNS TABLE(order_id uuid, order_number bigint, pickup_address jsonb, distance_from_washer_miles double precision, effective_radius_miles numeric, cluster_key text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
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
  ) then raise exception 'Only approved washers can view dispatch orders'; end if;

  select latitude, longitude into v_lat, v_lon
  from public.provider_service_locations where provider_id = v_provider_id and active = true;
  if v_lat is null or v_lon is null then raise exception 'Add an active service address before viewing nearby orders'; end if;

  select base_radius_miles, expanded_radius_miles, expansion_order_threshold
    into v_base, v_expanded, v_threshold
  from public.dispatch_settings where singleton = true;

  select count(*) into v_backlog from public.orders o
  where o.provider_id is null and o.status = 'placed'
    and o.pickup_latitude is not null and o.pickup_longitude is not null
    and public.distance_miles(v_lat, v_lon, o.pickup_latitude, o.pickup_longitude) <= v_base
    and (o.requested_pickup_window_start is null or private.order_has_confirmed_pickup_hold(o.id));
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
    and (o.requested_pickup_window_start is null or private.order_has_confirmed_pickup_hold(o.id))
    and private.provider_can_handle_order(v_provider_id, o.id)
  order by 4, o.created_at;
end;
$function$;


CREATE OR REPLACE FUNCTION private.claim_pickup_batch_impl(p_order_ids uuid[], p_window_start timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  ) then raise exception 'Only approved washers can claim orders'; end if;
  if p_order_ids is null or cardinality(p_order_ids) < 1 then raise exception 'Select at least one order'; end if;
  if cardinality(p_order_ids) <> (select count(distinct x) from unnest(p_order_ids) as x) then raise exception 'Duplicate order IDs are not allowed'; end if;
  if p_window_start <= now() or p_window_start > now() + interval '7 days' then raise exception 'Choose a pickup window starting within the next seven days'; end if;

  select latitude, longitude into v_lat, v_lon from public.provider_service_locations
  where provider_id = v_provider_id and active = true;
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

  perform 1 from public.orders o where o.id = any(p_order_ids) order by o.id for update;

  select count(distinct o.id) into v_count from public.orders o
  where o.id = any(p_order_ids) and o.provider_id is null and o.status = 'placed'
    and o.pickup_latitude is not null and o.pickup_longitude is not null
    and public.distance_miles(v_lat, v_lon, o.pickup_latitude, o.pickup_longitude) <= v_radius
    and private.provider_can_handle_order(v_provider_id, o.id)
    and (o.requested_pickup_window_start is null or (exists (select 1 from public.pickup_window_holds h where h.order_id=o.id and h.status='confirmed') and p_window_start >= o.requested_pickup_window_start and p_window_start + interval '1 hour' <= o.requested_pickup_window_end));
  if v_count <> cardinality(p_order_ids) then
    raise exception 'One or more orders are unavailable, outside your service radius, or require a larger washer';
  end if;

  select o.pickup_latitude, o.pickup_longitude into v_anchor_lat, v_anchor_lon
  from public.orders o where o.id = p_order_ids[1];
  select count(*) into v_count from public.orders o
  where o.id = any(p_order_ids)
    and public.distance_miles(v_anchor_lat, v_anchor_lon, o.pickup_latitude, o.pickup_longitude) <= v_cluster_spread;
  if v_count <> cardinality(p_order_ids) then raise exception 'Selected orders are too far apart to form one nearby pickup route'; end if;

  insert into public.pickup_batches(provider_id, pickup_window_start, pickup_window_end)
  values (v_provider_id, p_window_start, p_window_start + interval '1 hour')
  returning id into v_batch_id;

  update public.orders o set provider_id = v_provider_id, status = 'pickup_scheduled',
    pickup_batch_id = v_batch_id, pickup_scheduled_at = p_window_start,
    pickup_window_start = p_window_start, pickup_window_end = p_window_start + interval '1 hour',
    updated_at = now()
  where o.id = any(p_order_ids) and o.provider_id is null and o.status = 'placed'
    and (o.requested_pickup_window_start is null or (exists (select 1 from public.pickup_window_holds h where h.order_id=o.id and h.status='confirmed') and p_window_start >= o.requested_pickup_window_start and p_window_start + interval '1 hour' <= o.requested_pickup_window_end));
  get diagnostics v_updated = row_count;
  if v_updated <> cardinality(p_order_ids) then raise exception 'Could not claim every selected order; please refresh dispatch'; end if;
  return v_batch_id;
end;
$function$;

