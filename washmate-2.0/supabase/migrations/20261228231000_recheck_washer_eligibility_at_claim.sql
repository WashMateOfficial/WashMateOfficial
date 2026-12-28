-- Revalidate the washer's coverage and availability at claim time.
-- This prevents stale broadcasts from granting a claim after eligibility changes.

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
  v_service_name text;
begin
  if p_washer_id is null
     or v_zip !~ '^\d{5}$'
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
      join public.washer_applications wa on wa.user_id = a.user_id
      where a.user_id = p_washer_id
        and a.expires_at > now()
        and wa.postal_code = v_zip
        and p_service_type = 'wash-fold'
        and private.wm_availability_matches_pickup(wa.availability, p_pickup_date, p_window_start)
    );
  end if;

  return exists (
    select 1
    from public.washer_applications wa
    join public.provider_services ps on ps.provider_id = wa.user_id and ps.active = true
    join public.services s on s.id = ps.service_id and s.active = true
    join public.service_zips sz on sz.provider_service_id = ps.id and sz.postal_code = v_zip
    where wa.user_id = p_washer_id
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

create or replace function private.wm_claim_broadcast_order_impl(p_order_id uuid)
returns table(order_id uuid, order_number bigint, washer_id uuid, customer_id uuid)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_washer_id uuid := auth.uid();
  v_order public.orders%rowtype;
  v_payment public.payments%rowtype;
begin
  if v_washer_id is null then
    raise exception 'Sign in with your WashMate washer account to claim an order';
  end if;

  select * into v_order
  from public.orders o
  where o.id = p_order_id
  for update;

  if not found or v_order.status <> 'pickup_scheduled' or v_order.provider_id is not null then
    raise exception 'This paid order has already been claimed or is no longer available';
  end if;

  if not private.wm_is_washer_eligible_for_pickup(
    v_washer_id,
    v_order.pickup_address->>'zip',
    v_order.service_type,
    (v_order.requested_pickup_window_start at time zone 'America/Chicago')::date,
    (v_order.requested_pickup_window_start at time zone 'America/Chicago')::time,
    coalesce(v_order.is_test, false)
  ) then
    raise exception 'This washer is no longer eligible for the order ZIP, service, or pickup window';
  end if;

  if not exists (
    select 1 from public.washer_order_broadcasts b
    where b.order_id = p_order_id
      and b.washer_id = v_washer_id
      and b.claimed_at is null
  ) then
    raise exception 'This paid order was not offered to your washer account';
  end if;

  select * into v_payment
  from public.payments p
  where p.order_id = p_order_id
    and p.customer_id = v_order.customer_id
    and p.provider_id is null
    and p.payment_provider = 'stripe'
    and p.status = 'succeeded'
    and p.amount_cents = v_order.total_cents
    and p.is_test = v_order.is_test
  order by p.created_at desc
  limit 1
  for update;

  if not found
     or v_payment.stripe_payment_intent_id is null
     or v_payment.stripe_charge_id is null then
    raise exception 'A verified successful Stripe payment is required before this order can be claimed';
  end if;

  if not exists (
    select 1 from public.pickup_window_holds h
    where h.order_id = p_order_id
      and h.customer_id = v_order.customer_id
      and h.status = 'confirmed'
  ) then
    raise exception 'The customer pickup reservation is not confirmed; this order cannot be claimed';
  end if;

  update public.orders o
    set provider_id = v_washer_id,
        provider_assigned_at = now(),
        updated_at = now(),
        booking_details = coalesce(o.booking_details, '{}'::jsonb)
          || jsonb_build_object(
            'fulfillment_mode','washer_claim_broadcast',
            'assignment_status','washer_claimed',
            'claimed_at',now()
          )
  where o.id = p_order_id
    and o.status = 'pickup_scheduled'
    and o.provider_id is null;

  if not found then
    raise exception 'Another washer claimed this order first';
  end if;

  update public.payments p
    set provider_id = v_washer_id,
        washer_target_cents = greatest(coalesce(v_order.washer_share_cents, 0), 0),
        updated_at = now()
  where p.id = v_payment.id
    and p.status = 'succeeded'
    and p.provider_id is null;

  if not found then
    raise exception 'The paid order assignment could not be saved; the claim was rolled back';
  end if;

  insert into public.order_events(
    order_id, actor_id, event_type, from_status, to_status, message, metadata
  )
  values (
    p_order_id, v_washer_id, 'washer_claimed_paid_order',
    'pickup_scheduled', 'pickup_scheduled',
    'Washer claimed an order after WashMate verified the customer payment.',
    jsonb_build_object('dispatch_mode','paid_order_first_claim_wins','stripe_payment_id',v_payment.id)
  );

  update public.washer_order_broadcasts
    set claimed_at = now(), updated_at = now()
  where order_id = p_order_id;

  return query select v_order.id, v_order.order_number, v_washer_id, v_order.customer_id;
end;
$function$;
