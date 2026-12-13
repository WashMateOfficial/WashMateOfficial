-- Daily washer workload protection: 120 lb standard target, 200 lb absolute ceiling.
-- Claims are checked server-side and serialized per washer/pickup date.

create table if not exists public.washer_daily_workload_overrides (
  provider_id uuid not null references public.profiles(id) on delete cascade,
  pickup_date date not null,
  daily_limit_lbs integer not null check (daily_limit_lbs between 121 and 200),
  reason text not null check (char_length(trim(reason)) between 10 and 1000),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  primary key (provider_id, pickup_date)
);

alter table public.washer_daily_workload_overrides enable row level security;
revoke all on public.washer_daily_workload_overrides from public, anon, authenticated;
grant all on public.washer_daily_workload_overrides to service_role;
grant select on public.washer_daily_workload_overrides to authenticated;
create policy "Washers can read their own daily workload overrides"
  on public.washer_daily_workload_overrides for select to authenticated
  using (
    provider_id = (select auth.uid())
    or exists (select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin')
  );

create or replace function public.admin_set_washer_daily_workload_override(
  p_provider_id uuid,
  p_pickup_date date,
  p_daily_limit_lbs integer,
  p_reason text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  ) then
    raise exception 'WashMate administrator access required';
  end if;
  if p_provider_id is null or p_pickup_date is null then
    raise exception 'Washer and pickup date are required';
  end if;
  if p_daily_limit_lbs not between 121 and 200 then
    raise exception 'An exception must be between 121 and the 200 lb hard ceiling';
  end if;
  if char_length(trim(coalesce(p_reason,''))) not between 10 and 1000 then
    raise exception 'Record a reason of at least 10 characters for the workload exception';
  end if;
  insert into public.washer_daily_workload_overrides(provider_id,pickup_date,daily_limit_lbs,reason,created_by)
  values (p_provider_id,p_pickup_date,p_daily_limit_lbs,trim(p_reason),auth.uid())
  on conflict (provider_id,pickup_date) do update
    set daily_limit_lbs=excluded.daily_limit_lbs,
        reason=excluded.reason,
        created_by=excluded.created_by,
        created_at=now();
  return true;
end;
$function$;

revoke all on function public.admin_set_washer_daily_workload_override(uuid,date,integer,text) from public, anon;
grant execute on function public.admin_set_washer_daily_workload_override(uuid,date,integer,text) to authenticated;

create or replace function public.wm_get_washer_daily_workload(
  p_pickup_date date,
  p_order_ids uuid[] default '{}'::uuid[]
)
returns table (
  current_lbs numeric,
  selected_lbs numeric,
  projected_lbs numeric,
  daily_limit_lbs integer,
  hard_ceiling_lbs integer,
  can_claim boolean,
  message text
)
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_provider_id uuid := auth.uid();
  v_current numeric := 0;
  v_selected numeric := 0;
  v_limit integer := 120;
  v_count integer := 0;
  v_valid_count integer := 0;
  v_missing_weight integer := 0;
begin
  if v_provider_id is null or not exists (
    select 1 from public.profiles p where p.id=v_provider_id and p.role='provider'
  ) then raise exception 'Only approved washers can view workload'; end if;
  if p_pickup_date is null then raise exception 'Pickup date is required'; end if;
  if coalesce(cardinality(p_order_ids),0) <> (
    select count(distinct x) from unnest(coalesce(p_order_ids,'{}'::uuid[])) as x
  ) then raise exception 'Duplicate order IDs are not allowed'; end if;

  select coalesce(sum(o.estimated_weight_lbs),0)
  into v_current
  from public.orders o
  where o.provider_id=v_provider_id
    and o.status in ('pickup_scheduled','picked_up','processing','ready','out_for_delivery')
    and (coalesce(o.pickup_window_start,o.pickup_scheduled_at) at time zone 'America/Chicago')::date=p_pickup_date;

  select count(*),coalesce(sum(o.estimated_weight_lbs),0),
    count(*) filter (where o.estimated_weight_lbs is null or o.estimated_weight_lbs<=0)
  into v_count,v_selected,v_missing_weight
  from public.orders o
  where o.id=any(coalesce(p_order_ids,'{}'::uuid[]))
    and o.provider_id is null and o.status='placed';

  v_valid_count := v_count;
  if v_valid_count <> coalesce(cardinality(p_order_ids),0) then
    v_missing_weight := greatest(v_missing_weight,1);
  end if;

  select coalesce(x.daily_limit_lbs,120) into v_limit
  from (select 1) seed
  left join public.washer_daily_workload_overrides x
    on x.provider_id=v_provider_id and x.pickup_date=p_pickup_date;

  return query select
    round(v_current,2),round(v_selected,2),round(v_current+v_selected,2),
    v_limit,200,
    (v_missing_weight=0 and v_current+v_selected<=v_limit and v_current+v_selected<=200),
    case
      when v_missing_weight>0 then 'One or more selected orders are unavailable or do not have a valid estimated weight.'
      when v_current+v_selected>200 then 'This route would exceed WashMate’s 200 lb absolute daily ceiling.'
      when v_current+v_selected>v_limit then 'This route would exceed the washer’s daily limit. Ask an administrator to review an exception.'
      else 'Within the daily workload limit.'
    end;
end;
$function$;

revoke all on function public.wm_get_washer_daily_workload(date,uuid[]) from public, anon;
grant execute on function public.wm_get_washer_daily_workload(date,uuid[]) to authenticated;

create or replace function private.enforce_washer_daily_workload_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_date date;
  v_limit integer := 120;
  v_current numeric := 0;
  v_weight numeric;
begin
  if new.provider_id is distinct from old.provider_id
     and new.provider_id is not null
     and new.status='pickup_scheduled' then
    if coalesce(new.estimated_weight_lbs,0)<=0 then
      raise exception 'This order has no valid estimated laundry weight and cannot be claimed yet';
    end if;
    v_weight := new.estimated_weight_lbs;
    if coalesce(new.pickup_window_start,new.pickup_scheduled_at) is null then
      raise exception 'A pickup date is required before checking washer workload';
    end if;
    v_date := (coalesce(new.pickup_window_start,new.pickup_scheduled_at) at time zone 'America/Chicago')::date;

    perform pg_advisory_xact_lock(hashtext(new.provider_id::text || '|' || v_date::text));

    select coalesce(x.daily_limit_lbs,120) into v_limit
    from (select 1) seed
    left join public.washer_daily_workload_overrides x
      on x.provider_id=new.provider_id and x.pickup_date=v_date;

    select coalesce(sum(o.estimated_weight_lbs),0) into v_current
    from public.orders o
    where o.provider_id=new.provider_id
      and o.id<>new.id
      and o.status in ('pickup_scheduled','picked_up','processing','ready','out_for_delivery')
      and (coalesce(o.pickup_window_start,o.pickup_scheduled_at) at time zone 'America/Chicago')::date=v_date;

    if v_current+v_weight>200 then
      raise exception 'Claim blocked: this would exceed WashMate’s 200 lb absolute daily ceiling';
    end if;
    if v_current+v_weight>v_limit then
      raise exception 'Claim blocked: this would exceed your % lb daily limit. Contact WashMate support for an administrator-reviewed exception.',v_limit;
    end if;
  end if;
  return new;
end;
$function$;

revoke all on function private.enforce_washer_daily_workload_limit() from public, anon, authenticated;
drop trigger if exists enforce_washer_daily_workload_limit on public.orders;
create trigger enforce_washer_daily_workload_limit
before update of provider_id, status on public.orders
for each row execute function private.enforce_washer_daily_workload_limit();
