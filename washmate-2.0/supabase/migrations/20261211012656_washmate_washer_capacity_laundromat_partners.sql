-- Washer capacity matching and laundromat partnership foundation.
create table public.washer_equipment (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.profiles(id) on delete cascade,
  label text not null,
  machine_type text not null default 'home' check (machine_type in ('home','commercial')),
  capacity_lbs numeric not null check (capacity_lbs between 5 and 100),
  supports_bedding boolean not null default false,
  supports_comforters boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index washer_equipment_provider_active_idx on public.washer_equipment(provider_id, active);
alter table public.washer_equipment enable row level security;
grant select, insert, update, delete on public.washer_equipment to authenticated;
create policy "Washers manage their own equipment"
  on public.washer_equipment for all to authenticated
  using ((select auth.uid()) = provider_id and exists (
    select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'provider'
  ))
  with check ((select auth.uid()) = provider_id and exists (
    select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'provider'
  ));

create table public.laundromat_partners (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  business_name text not null,
  contact_name text not null,
  contact_email text not null,
  contact_phone text not null,
  address jsonb not null,
  latitude double precision,
  longitude double precision,
  description text,
  status text not null default 'pending' check (status in ('pending','under_review','approved','rejected','suspended')),
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  review_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(owner_user_id),
  check (latitude is null or latitude between -90 and 90),
  check (longitude is null or longitude between -180 and 180)
);
create index laundromat_partners_status_idx on public.laundromat_partners(status);
alter table public.laundromat_partners enable row level security;
grant select, insert, update on public.laundromat_partners to authenticated;
create policy "Owners can read their laundromat application"
  on public.laundromat_partners for select to authenticated
  using ((select auth.uid()) = owner_user_id);
create policy "Owners can submit laundromat applications"
  on public.laundromat_partners for insert to authenticated
  with check ((select auth.uid()) = owner_user_id and status = 'pending' and reviewed_by is null and reviewed_at is null);
create policy "Owners can edit pending laundromat applications"
  on public.laundromat_partners for update to authenticated
  using ((select auth.uid()) = owner_user_id and status in ('pending','under_review'))
  with check ((select auth.uid()) = owner_user_id and status in ('pending','under_review') and reviewed_by is null and reviewed_at is null);
create policy "Admins review laundromat partner applications"
  on public.laundromat_partners for update to authenticated
  using (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
create policy "Approved laundromat partners are publicly discoverable"
  on public.laundromat_partners for select to anon, authenticated
  using (status = 'approved');

create table public.laundromat_equipment (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references public.laundromat_partners(id) on delete cascade,
  label text not null,
  machine_type text not null default 'commercial' check (machine_type in ('commercial','industrial')),
  capacity_lbs numeric not null check (capacity_lbs between 5 and 200),
  supports_bedding boolean not null default false,
  supports_comforters boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index laundromat_equipment_partner_active_idx on public.laundromat_equipment(partner_id, active);
alter table public.laundromat_equipment enable row level security;
grant select, insert, update, delete on public.laundromat_equipment to authenticated;
create policy "Approved partner equipment is visible to washers"
  on public.laundromat_equipment for select to authenticated
  using (active = true and exists (
    select 1 from public.laundromat_partners p where p.id = partner_id and p.status = 'approved'
  ));
create policy "Laundromat owners manage their own equipment"
  on public.laundromat_equipment for all to authenticated
  using (exists (
    select 1 from public.laundromat_partners p where p.id = partner_id
      and p.owner_user_id = (select auth.uid()) and p.status = 'approved'
  ))
  with check (exists (
    select 1 from public.laundromat_partners p where p.id = partner_id
      and p.owner_user_id = (select auth.uid()) and p.status = 'approved'
  ));

create table public.washer_laundromat_access (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.profiles(id) on delete cascade,
  partner_id uuid not null references public.laundromat_partners(id) on delete cascade,
  status text not null default 'requested' check (status in ('requested','approved','rejected','revoked')),
  requested_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id),
  unique(provider_id, partner_id)
);
create index washer_laundromat_access_partner_status_idx on public.washer_laundromat_access(partner_id,status);
alter table public.washer_laundromat_access enable row level security;
grant select, insert, update on public.washer_laundromat_access to authenticated;
create policy "Washers view and request laundromat access"
  on public.washer_laundromat_access for select to authenticated
  using ((select auth.uid()) = provider_id);
create policy "Approved washers can request laundromat access"
  on public.washer_laundromat_access for insert to authenticated
  with check ((select auth.uid()) = provider_id and status = 'requested'
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'provider')
    and exists (select 1 from public.laundromat_partners lp where lp.id = partner_id and lp.status = 'approved'));
create policy "Partner owners review washer access requests"
  on public.washer_laundromat_access for update to authenticated
  using (exists (
    select 1 from public.laundromat_partners lp where lp.id = partner_id
      and lp.owner_user_id = (select auth.uid()) and lp.status = 'approved'
  ))
  with check (exists (
    select 1 from public.laundromat_partners lp where lp.id = partner_id
      and lp.owner_user_id = (select auth.uid()) and lp.status = 'approved'
  ) and status in ('approved','rejected','revoked'));

alter table public.orders
  add column load_category text not null default 'standard'
    check (load_category in ('standard','bulky_bedding','comforter','oversized')),
  add column minimum_washer_capacity_lbs numeric
    check (minimum_washer_capacity_lbs is null or minimum_washer_capacity_lbs between 5 and 200),
  add column requires_bedding_support boolean not null default false,
  add column requires_comforter_support boolean not null default false;

create or replace function private.provider_can_handle_order(p_provider_id uuid, p_order_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not distinct from p_provider_id
    and exists (
      select 1 from public.orders o where o.id = p_order_id and (
        exists (
          select 1 from public.washer_equipment we
          where we.provider_id = p_provider_id and we.active = true
            and we.capacity_lbs >= coalesce(o.minimum_washer_capacity_lbs, 5)
            and (not o.requires_bedding_support or we.supports_bedding)
            and (not o.requires_comforter_support or we.supports_comforters)
        )
        or exists (
          select 1 from public.washer_laundromat_access wa
          join public.laundromat_equipment le on le.partner_id = wa.partner_id
          join public.laundromat_partners lp on lp.id = wa.partner_id
          where wa.provider_id = p_provider_id and wa.status = 'approved'
            and lp.status = 'approved' and le.active = true
            and le.capacity_lbs >= coalesce(o.minimum_washer_capacity_lbs, 5)
            and (not o.requires_bedding_support or le.supports_bedding)
            and (not o.requires_comforter_support or le.supports_comforters)
        )
      )
    );
$$;
revoke all on function private.provider_can_handle_order(uuid,uuid) from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function private.provider_can_handle_order(uuid,uuid) to authenticated;

create or replace function public.available_pickup_orders()
returns table (order_id uuid, order_number bigint, pickup_address jsonb,
  distance_from_washer_miles double precision, effective_radius_miles numeric,
  cluster_key text, created_at timestamptz)
language plpgsql stable set search_path = ''
as $$
declare
  v_provider_id uuid := auth.uid(); v_lat double precision; v_lon double precision;
  v_radius numeric; v_backlog integer; v_threshold integer; v_base numeric; v_expanded numeric;
begin
  if v_provider_id is null or not exists (select 1 from public.profiles p where p.id=v_provider_id and p.role='provider')
    then raise exception 'Only approved washers can view dispatch orders'; end if;
  select latitude,longitude into v_lat,v_lon from public.provider_service_locations
    where provider_id=v_provider_id and active=true;
  if v_lat is null or v_lon is null then raise exception 'Add an active service address before viewing nearby orders'; end if;
  select base_radius_miles,expanded_radius_miles,expansion_order_threshold into v_base,v_expanded,v_threshold
    from public.dispatch_settings where singleton=true;
  select count(*) into v_backlog from public.orders o where o.provider_id is null and o.status='placed'
    and o.pickup_latitude is not null and o.pickup_longitude is not null
    and public.distance_miles(v_lat,v_lon,o.pickup_latitude,o.pickup_longitude)<=v_base;
  v_radius:=case when v_backlog>=v_threshold then v_expanded else v_base end;
  return query select o.id,o.order_number,o.pickup_address,
    public.distance_miles(v_lat,v_lon,o.pickup_latitude,o.pickup_longitude),v_radius,
    coalesce(nullif(o.pickup_address->>'postal_code',''),nullif(o.pickup_address->>'zip',''),'Nearby'),o.created_at
  from public.orders o where o.provider_id is null and o.status='placed'
    and o.pickup_latitude is not null and o.pickup_longitude is not null
    and public.distance_miles(v_lat,v_lon,o.pickup_latitude,o.pickup_longitude)<=v_radius
    and private.provider_can_handle_order(v_provider_id,o.id)
  order by 4,o.created_at;
end;
$$;
revoke all on function public.available_pickup_orders() from public, anon;
grant execute on function public.available_pickup_orders() to authenticated;

create or replace function private.claim_pickup_batch_impl(p_order_ids uuid[],p_window_start timestamptz)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_provider_id uuid:=auth.uid(); v_batch_id uuid; v_lat double precision; v_lon double precision;
  v_anchor_lat double precision; v_anchor_lon double precision; v_radius numeric; v_backlog integer;
  v_threshold integer; v_base numeric; v_expanded numeric; v_max_orders integer; v_cluster_spread numeric;
  v_count integer; v_updated integer;
begin
  if v_provider_id is null or not exists(select 1 from public.profiles p where p.id=v_provider_id and p.role='provider')
    then raise exception 'Only approved washers can claim orders'; end if;
  if p_order_ids is null or cardinality(p_order_ids)<1 then raise exception 'Select at least one order'; end if;
  if cardinality(p_order_ids)<>(select count(distinct x) from unnest(p_order_ids) as x) then raise exception 'Duplicate order IDs are not allowed'; end if;
  if p_window_start<=now() or p_window_start>now()+interval '7 days' then raise exception 'Choose a pickup window starting within the next seven days'; end if;
  select latitude,longitude into v_lat,v_lon from public.provider_service_locations where provider_id=v_provider_id and active=true;
  if v_lat is null or v_lon is null then raise exception 'Add an active service address first'; end if;
  select base_radius_miles,expanded_radius_miles,expansion_order_threshold,max_orders_per_batch,max_cluster_spread_miles
    into v_base,v_expanded,v_threshold,v_max_orders,v_cluster_spread from public.dispatch_settings where singleton=true;
  if cardinality(p_order_ids)>v_max_orders then raise exception 'Too many orders in one pickup route'; end if;
  select count(*) into v_backlog from public.orders o where o.provider_id is null and o.status='placed'
    and o.pickup_latitude is not null and o.pickup_longitude is not null
    and public.distance_miles(v_lat,v_lon,o.pickup_latitude,o.pickup_longitude)<=v_base;
  v_radius:=case when v_backlog>=v_threshold then v_expanded else v_base end;
  perform 1 from public.orders o where o.id=any(p_order_ids) order by o.id for update;
  select count(distinct o.id) into v_count from public.orders o
    where o.id=any(p_order_ids) and o.provider_id is null and o.status='placed'
      and o.pickup_latitude is not null and o.pickup_longitude is not null
      and public.distance_miles(v_lat,v_lon,o.pickup_latitude,o.pickup_longitude)<=v_radius
      and private.provider_can_handle_order(v_provider_id,o.id);
  if v_count<>cardinality(p_order_ids) then raise exception 'One or more orders are unavailable, outside your service radius, or require a larger washer'; end if;
  select o.pickup_latitude,o.pickup_longitude into v_anchor_lat,v_anchor_lon from public.orders o where o.id=p_order_ids[1];
  select count(*) into v_count from public.orders o where o.id=any(p_order_ids)
    and public.distance_miles(v_anchor_lat,v_anchor_lon,o.pickup_latitude,o.pickup_longitude)<=v_cluster_spread;
  if v_count<>cardinality(p_order_ids) then raise exception 'Selected orders are too far apart to form one nearby pickup route'; end if;
  insert into public.pickup_batches(provider_id,pickup_window_start,pickup_window_end)
    values(v_provider_id,p_window_start,p_window_start+interval '1 hour') returning id into v_batch_id;
  update public.orders o set provider_id=v_provider_id,status='pickup_scheduled',pickup_batch_id=v_batch_id,
    pickup_scheduled_at=p_window_start,pickup_window_start=p_window_start,
    pickup_window_end=p_window_start+interval '1 hour',updated_at=now()
    where o.id=any(p_order_ids) and o.provider_id is null and o.status='placed';
  get diagnostics v_updated=row_count;
  if v_updated<>cardinality(p_order_ids) then raise exception 'Could not claim every selected order; please refresh dispatch'; end if;
  return v_batch_id;
end;
$$;
revoke all on function private.claim_pickup_batch_impl(uuid[],timestamptz) from public,anon,authenticated;
grant execute on function private.claim_pickup_batch_impl(uuid[],timestamptz) to authenticated;
