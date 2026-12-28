-- Production fulfillment eligibility also requires a verified, unbanned account
-- and an active Stripe Connect recipient with transfers enabled. Staging-only test
-- access remains separate and does not require or enable payouts.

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
        and private.wm_availability_matches_pickup(wa.availability, p_pickup_date, p_window_start)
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
