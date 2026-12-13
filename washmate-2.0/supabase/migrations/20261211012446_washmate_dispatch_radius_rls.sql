-- Restrict direct table reads and claims to the current demand-adjusted radius.
-- The helper is SECURITY DEFINER only because it must count unclaimed orders without
-- recursively re-entering the orders RLS policy. It returns a boolean for one order
-- and rejects every caller whose auth.uid() is not the provider being checked.

create or replace function private.provider_can_access_unclaimed_order(
  p_provider_id uuid,
  p_order_id uuid
) returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_lat double precision;
  v_lon double precision;
  v_order_lat double precision;
  v_order_lon double precision;
  v_base numeric;
  v_expanded numeric;
  v_threshold integer;
  v_backlog integer;
  v_radius numeric;
begin
  if p_provider_id is null or auth.uid() is distinct from p_provider_id then
    return false;
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.id = p_provider_id and p.role = 'provider'
  ) then
    return false;
  end if;

  select loc.latitude, loc.longitude into v_lat, v_lon
  from public.provider_service_locations loc
  where loc.provider_id = p_provider_id and loc.active = true;

  if v_lat is null or v_lon is null then return false; end if;

  select base_radius_miles, expanded_radius_miles, expansion_order_threshold
    into v_base, v_expanded, v_threshold
  from public.dispatch_settings where singleton = true;

  select count(*) into v_backlog
  from public.orders o
  where o.provider_id is null and o.status = 'placed'
    and o.pickup_latitude is not null and o.pickup_longitude is not null
    and public.distance_miles(v_lat, v_lon, o.pickup_latitude, o.pickup_longitude) <= v_base;

  v_radius := case when v_backlog >= v_threshold then v_expanded else v_base end;

  select o.pickup_latitude, o.pickup_longitude into v_order_lat, v_order_lon
  from public.orders o
  where o.id = p_order_id and o.provider_id is null and o.status = 'placed';

  if v_order_lat is null or v_order_lon is null then return false; end if;

  return public.distance_miles(v_lat, v_lon, v_order_lat, v_order_lon) <= v_radius;
end;
$$;

revoke all on function private.provider_can_access_unclaimed_order(uuid,uuid) from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function private.provider_can_access_unclaimed_order(uuid,uuid) to authenticated;

drop policy if exists "Customers and eligible nearby providers can read orders" on public.orders;
create policy "Customers and eligible nearby providers can read orders"
  on public.orders for select to authenticated using (
    (select auth.uid()) = customer_id
    or (select auth.uid()) = provider_id
    or private.provider_can_access_unclaimed_order((select auth.uid()), id)
  );

drop policy if exists "Approved providers can claim and update their pickup orders" on public.orders;
create policy "Approved providers can claim and update their pickup orders"
  on public.orders for update to authenticated
  using (
    private.provider_can_access_unclaimed_order((select auth.uid()), id)
    or (provider_id = (select auth.uid()) and status = 'pickup_scheduled')
  )
  with check (
    provider_id = (select auth.uid())
    and status in ('pickup_scheduled','picked_up')
    and pickup_batch_id is not null
    and pickup_window_start is not null
    and pickup_window_end = pickup_window_start + interval '1 hour'
  );
