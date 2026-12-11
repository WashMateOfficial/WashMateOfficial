-- Keep order claims and pickup status changes behind narrow, validated RPCs.
-- Browser clients can no longer edit provider assignment or pickup windows directly.

create or replace function private.claim_pickup_batch_impl(
  p_order_ids uuid[],
  p_window_start timestamptz
) returns uuid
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
  from public.provider_service_locations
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

  get diagnostics v_updated = row_count;
  if v_updated <> cardinality(p_order_ids) then
    raise exception 'Could not claim every selected order; please refresh dispatch';
  end if;

  return v_batch_id;
end;
$$;
revoke all on function private.claim_pickup_batch_impl(uuid[],timestamptz) from public, anon, authenticated;
grant execute on function private.claim_pickup_batch_impl(uuid[],timestamptz) to authenticated;

create or replace function public.claim_pickup_batch(
  p_order_ids uuid[],
  p_window_start timestamptz
) returns uuid
language sql
set search_path = ''
as $$
  select private.claim_pickup_batch_impl(p_order_ids, p_window_start);
$$;
revoke all on function public.claim_pickup_batch(uuid[],timestamptz) from public, anon;
grant execute on function public.claim_pickup_batch(uuid[],timestamptz) to authenticated;

create or replace function private.mark_order_picked_up_impl(p_order_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_provider_id uuid := auth.uid();
  v_updated integer;
begin
  if v_provider_id is null or not exists (
    select 1 from public.profiles p where p.id = v_provider_id and p.role = 'provider'
  ) then raise exception 'Only approved washers can update pickup status'; end if;

  update public.orders
  set status = 'picked_up', updated_at = now()
  where id = p_order_id and provider_id = v_provider_id and status = 'pickup_scheduled';

  get diagnostics v_updated = row_count;
  if v_updated <> 1 then raise exception 'This order is not an active pickup assigned to you'; end if;
  return true;
end;
$$;
revoke all on function private.mark_order_picked_up_impl(uuid) from public, anon, authenticated;
grant execute on function private.mark_order_picked_up_impl(uuid) to authenticated;

create or replace function public.mark_order_picked_up(p_order_id uuid)
returns boolean
language sql
set search_path = ''
as $$
  select private.mark_order_picked_up_impl(p_order_id);
$$;
revoke all on function public.mark_order_picked_up(uuid) from public, anon;
grant execute on function public.mark_order_picked_up(uuid) to authenticated;

drop policy if exists "Approved providers can claim and update their pickup orders" on public.orders;
revoke update (provider_id, status, pickup_batch_id, pickup_scheduled_at,
  pickup_window_start, pickup_window_end, updated_at) on public.orders from authenticated;

drop policy if exists "Providers can create their own pickup batches" on public.pickup_batches;
revoke insert on public.pickup_batches from authenticated;
