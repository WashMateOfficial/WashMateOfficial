-- Real washer availability must identify the days covered; a vague "Afternoons"
-- entry is acceptable only for temporary staging test access, never for live dispatch.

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
  with request as (
    select lower(trim(coalesce(p_availability, ''))) as availability,
           extract(isodow from p_pickup_date)::integer as day_of_week
  )
  select
    request.availability <> ''
    and (
      request.availability like '%daily%'
      or request.availability like '%every day%'
      or request.availability like '%any day%'
      or request.availability like '%anytime%'
      or request.availability like '%all day%'
      or (request.availability like '%weekday%' and request.day_of_week between 1 and 5)
      or (request.availability like '%weekend%' and request.day_of_week in (6, 7))
      or (request.availability like '%monday%' and request.day_of_week = 1)
      or (request.availability like '%tuesday%' and request.day_of_week = 2)
      or (request.availability like '%wednesday%' and request.day_of_week = 3)
      or (request.availability like '%thursday%' and request.day_of_week = 4)
      or (request.availability like '%friday%' and request.day_of_week = 5)
      or (request.availability like '%saturday%' and request.day_of_week = 6)
      or (request.availability like '%sunday%' and request.day_of_week = 7)
    )
    and (
      request.availability like '%anytime%'
      or request.availability like '%all day%'
      or (request.availability like '%morning%' and p_window_start in (time '08:00', time '10:00'))
      or (request.availability like '%afternoon%' and p_window_start in (time '12:00', time '14:00', time '16:00'))
      or (request.availability like '%evening%' and p_window_start = time '16:00')
    )
  from request;
$function$;

create or replace function private.wm_test_availability_matches_pickup(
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
     or v_zip !~ '^[0-9]{5}$'
     or p_pickup_date is null
     or p_window_start not in (time '08:00', time '10:00', time '12:00', time '14:00', time '16:00')
     or p_service_type not in ('wash-fold', 'mixed') then
    return false;
  end if;

  if coalesce(p_is_test, false) then
    return exists (
      select 1
      from private.wm_staging_washer_test_access a
      join public.profiles p on p.id = a.user_id and p.role = 'provider'
      join auth.users u on u.id = a.user_id
      join public.washer_applications wa on wa.user_id = a.user_id
      where a.user_id = p_washer_id
        and a.expires_at > now()
        and u.email_confirmed_at is not null
        and (u.banned_until is null or u.banned_until <= now())
        and wa.postal_code = v_zip
        and p_service_type = 'wash-fold'
        and private.wm_test_availability_matches_pickup(wa.availability, p_pickup_date, p_window_start)
    );
  end if;

  return exists (
    select 1
    from public.washer_applications wa
    join auth.users u on u.id = wa.user_id
    join public.provider_services ps on ps.provider_id = wa.user_id and ps.active = true
    join public.services s on s.id = ps.service_id and s.active = true
    join public.service_zips sz on sz.provider_service_id = ps.id and sz.postal_code = v_zip
    join public.stripe_connected_accounts sca on sca.provider_id = wa.user_id
      and sca.account_status = 'active'
      and sca.transfers_status = 'active'
    where wa.user_id = p_washer_id
      and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until <= now())
      and private.wm_is_fully_approved_washer(wa.user_id)
      and (
        (p_service_type = 'wash-fold' and (
          (lower(coalesce(s.name, '')) like '%wash%' and lower(coalesce(s.name, '')) like '%fold%')
          or (lower(coalesce(ps.display_name, '')) like '%wash%' and lower(coalesce(ps.display_name, '')) like '%fold%')
        ))
        or
        (p_service_type = 'mixed' and (
          lower(coalesce(s.name, '')) like '%mixed%'
          or lower(coalesce(ps.display_name, '')) like '%mixed%'
        ))
      )
      and private.wm_availability_matches_pickup(wa.availability, p_pickup_date, p_window_start)
  );
end;
$function$;

revoke all on function private.wm_availability_matches_pickup(text,date,time) from public, anon, authenticated;
revoke all on function private.wm_test_availability_matches_pickup(text,date,time) from public, anon, authenticated;
revoke all on function private.wm_is_washer_eligible_for_pickup(uuid,text,text,date,time,boolean) from public, anon, authenticated;
