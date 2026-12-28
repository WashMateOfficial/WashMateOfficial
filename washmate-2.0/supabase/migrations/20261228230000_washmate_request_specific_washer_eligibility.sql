-- Match each pickup request to a washer who can actually fulfill it.
-- Staging test access is isolated from real-order eligibility and never grants live approval.

create or replace function private.wm_availability_matches_pickup(
  p_availability text,
  p_pickup_date date,
  p_window_start time
)
returns boolean
language sql
immutable
set search_path to ''
as $function$
  select
    nullif(trim(coalesce(p_availability, '')), '') is not null
    and not (
      lower(p_availability) like '%weekday%'
      and extract(isodow from p_pickup_date) > 5
    )
    and not (
      lower(p_availability) like '%weekend%'
      and extract(isodow from p_pickup_date) < 6
    )
    and (
      lower(p_availability) like '%anytime%'
      or lower(p_availability) like '%all day%'
      or (lower(p_availability) like '%morning%' and p_window_start in (time '08:00', time '10:00'))
      or (lower(p_availability) like '%afternoon%' and p_window_start in (time '12:00', time '14:00', time '16:00'))
      or (lower(p_availability) like '%evening%' and p_window_start = time '16:00')
    );
$function$;

create or replace function private.wm_is_washer_eligible_for_pickup(
  p_washer_id uuid,
  p_postal_code text,
  p_service_type text,
  p_pickup_date date,
  p_window_start time,
  p_is_test boolean
)
returns boolean
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_zip text := trim(coalesce(p_postal_code, ''));
begin
  if p_washer_id is null
     or v_zip !~ '^\d{5}$'
     or p_pickup_date is null
     or p_window_start not in (time '08:00', time '10:00', time '12:00', time '14:00', time '16:00')
     or p_service_type not in ('wash-fold', 'mixed') then
    return false;
  end if;

  if coalesce(p_is_test, false) then
    -- A test override is deliberately narrow: it is not a real washer approval,
    -- and it only covers the test washer's registered ZIP, wash-and-fold, and
    -- the time band recorded in the washer's application.
    return exists (
      select 1
      from private.wm_staging_washer_test_access a
      join public.profiles p on p.id = a.user_id and p.role = 'provider'
      join public.washer_applications wa on wa.user_id = a.user_id
      where a.user_id = p_washer_id
        and a.expires_at > now()
        and wa.postal_code = v_zip
        and p_service_type = 'wash-fold'
        and private.wm_availability_matches_pickup(wa.availability, p_pickup_date, p_window_start)
    );
  end if;

  -- Real orders require full verification, an active matching service, explicit
  -- per-service ZIP coverage, and a compatible day/time from the application.
  return exists (
    select 1
    from public.washer_applications wa
    join public.provider_services ps on ps.provider_id = wa.user_id and ps.active = true
    join public.services s on s.id = ps.service_id and s.active = true
    join public.service_zips sz on sz.provider_service_id = ps.id and sz.postal_code = v_zip
    where wa.user_id = p_washer_id
      and private.wm_is_fully_approved_washer(wa.user_id)
      and (
        (p_service_type = 'wash-fold' and
          regexp_replace(lower(coalesce(s.name, '')), '[^a-z0-9]+', '-', 'g')
            in ('wash-fold', 'wash-and-fold', 'laundry-wash-fold'))
        or
        (p_service_type = 'mixed' and
          regexp_replace(lower(coalesce(s.name, '')), '[^a-z0-9]+', '-', 'g')
            in ('mixed', 'mixed-load', 'mixed-laundry'))
      )
      and private.wm_availability_matches_pickup(wa.availability, p_pickup_date, p_window_start)
  );
end;
$function$;

create or replace function private.wm_count_eligible_washers_for_pickup(
  p_postal_code text,
  p_service_type text,
  p_pickup_date date,
  p_window_start time,
  p_is_test boolean
)
returns integer
language sql
stable
security definer
set search_path to ''
as $function$
  select count(*)::integer
  from public.washer_applications wa
  where private.wm_is_washer_eligible_for_pickup(
    wa.user_id, p_postal_code, p_service_type, p_pickup_date, p_window_start, p_is_test
  );
$function$;

create or replace function public.wm_get_pickup_window_availability_for_request(
  p_pickup_date date,
  p_postal_code text,
  p_service_type text,
  p_is_test boolean default false
)
returns table(
  window_start time,
  window_end time,
  remaining_capacity integer,
  available boolean,
  eligible_washer_count integer
)
language sql
security definer
set search_path to ''
as $function$
  select
    slots.window_start,
    slots.window_end,
    case when eligible.count > 0 then slots.remaining_capacity else 0 end,
    slots.available and eligible.count > 0,
    eligible.count
  from public.wm_get_pickup_window_availability(p_pickup_date) slots
  cross join lateral (
    select private.wm_count_eligible_washers_for_pickup(
      p_postal_code,
      p_service_type,
      p_pickup_date,
      slots.window_start,
      p_is_test
    ) as count
  ) eligible
  order by slots.window_start;
$function$;

revoke all on function private.wm_availability_matches_pickup(text,date,time) from public, anon, authenticated;
revoke all on function private.wm_is_washer_eligible_for_pickup(uuid,text,text,date,time,boolean) from public, anon, authenticated;
revoke all on function private.wm_count_eligible_washers_for_pickup(text,text,date,time,boolean) from public, anon, authenticated;
revoke all on function public.wm_get_pickup_window_availability_for_request(date,text,text,boolean) from public, anon, authenticated;
grant execute on function public.wm_get_pickup_window_availability_for_request(date,text,text,boolean) to service_role;

create or replace function public.wm_create_checkout_order_with_pickup(
  p_customer_id uuid,
  p_service_type text,
  p_bag_count integer,
  p_bag_fill text,
  p_contact jsonb,
  p_pickup_address jsonb,
  p_estimated_latitude double precision,
  p_estimated_longitude double precision,
  p_pickup_notes text,
  p_laundry_notes text,
  p_includes_bedding boolean,
  p_includes_comforter boolean,
  p_pickup_date date,
  p_window_start time without time zone
)
returns table(order_id uuid, payment_id uuid, order_number bigint, amount_cents integer, estimated_weight_lbs numeric)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_order record;
  v_capacity integer;
  v_hold_minutes integer;
  v_active_count integer;
  v_window_end time := p_window_start + interval '2 hours';
  v_window_start_at timestamptz;
  v_window_end_at timestamptz;
  v_is_test boolean := coalesce(current_setting('washmate.is_test_order', true), 'false') = 'true';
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
  if trim(coalesce(p_pickup_address->>'zip','')) !~ '^\d{5}$' then
    raise exception 'A valid five-digit pickup ZIP code is required';
  end if;

  v_window_start_at := (p_pickup_date + p_window_start) at time zone 'America/Chicago';
  v_window_end_at := (p_pickup_date + v_window_end) at time zone 'America/Chicago';
  if v_window_start_at <= now() then raise exception 'That pickup window has already started'; end if;

  if not exists (
    select 1
    from public.washer_applications wa
    where private.wm_is_washer_eligible_for_pickup(
      wa.user_id,
      p_pickup_address->>'zip',
      p_service_type,
      p_pickup_date,
      p_window_start,
      v_is_test
    )
  ) then
    raise exception 'No eligible washer is available for this pickup ZIP, service, and time window';
  end if;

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

create or replace function private.wm_broadcast_new_order_to_washers()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_pickup_date date;
  v_window_start time;
  v_zip text;
begin
  if new.status <> 'pending_payment' or new.provider_id is not null
     or new.requested_pickup_window_start is null then
    return new;
  end if;

  v_pickup_date := (new.requested_pickup_window_start at time zone 'America/Chicago')::date;
  v_window_start := (new.requested_pickup_window_start at time zone 'America/Chicago')::time;
  v_zip := nullif(trim(new.pickup_address->>'zip'), '');
  if v_zip is null then return new; end if;

  insert into public.washer_order_broadcasts (
    order_id, washer_id, washer_email, pickup_zip, service_type,
    estimated_weight_lbs, estimated_bag_count,
    requested_pickup_window_start, requested_pickup_window_end
  )
  select
    new.id, eligible.user_id, eligible.email, v_zip,
    new.service_type, new.estimated_weight_lbs, new.estimated_bag_count,
    new.requested_pickup_window_start, new.requested_pickup_window_end
  from (
    select wa.user_id, coalesce(nullif(trim(wa.email), ''), u.email) as email
    from public.washer_applications wa
    join auth.users u on u.id = wa.user_id
    where private.wm_is_washer_eligible_for_pickup(
      wa.user_id, v_zip, new.service_type, v_pickup_date, v_window_start, coalesce(new.is_test, false)
    )
  ) eligible
  where nullif(trim(eligible.email), '') is not null
  on conflict (order_id, washer_id) do nothing;

  return new;
end;
$function$;
