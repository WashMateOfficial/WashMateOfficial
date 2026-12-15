create or replace function public.wm_reserve_square_washer(p_order_id uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_provider_id uuid;
  v_rate integer;
  v_commission integer;
  v_pickup_date date;
begin
  if (select auth.jwt() ->> 'role') <> 'service_role' then raise exception 'Trusted server role required'; end if;
  select * into v_order from public.orders where id=p_order_id for update;
  if not found or v_order.status <> 'pending_payment' then raise exception 'Pending payment order not found'; end if;
  if v_order.pickup_latitude is null or v_order.pickup_longitude is null
     or v_order.requested_pickup_window_start is null
     or coalesce(v_order.estimated_weight_lbs,0)<=0 then
    raise exception 'Verified pickup coordinates, time, and load weight are required';
  end if;
  v_pickup_date := (v_order.requested_pickup_window_start at time zone 'America/Chicago')::date;
  perform pg_advisory_xact_lock(hashtext(v_pickup_date::text));
  select commission_rate_bps into v_rate from public.square_commission_settings where singleton=true;
  v_rate := coalesce(v_rate,2000);

  select p.id into v_provider_id
  from public.profiles p
  join public.washer_applications wa on wa.user_id=p.id
  join public.provider_service_locations psl on psl.provider_id=p.id
  join public.square_seller_connections sc on sc.provider_id=p.id
  where p.role='provider'
    and wa.application_status='approved'
    and wa.screening_status='clear'
    and wa.authorized_at is not null
    and wa.authorization_revoked_at is null
    and psl.active=true and psl.is_online=true
    and sc.connection_status='active'
    and sc.merchant_id is not null and sc.location_id is not null
    and psl.latitude is not null and psl.longitude is not null
    and 3958.8 * acos(least(1.0,greatest(-1.0,
      sin(radians(v_order.pickup_latitude)) * sin(radians(psl.latitude)) +
      cos(radians(v_order.pickup_latitude)) * cos(radians(psl.latitude)) *
      cos(radians(psl.longitude - v_order.pickup_longitude))
    ))) <= 30
    and (
      select coalesce(sum(active_orders.estimated_weight_lbs),0)
      from public.orders active_orders
      where active_orders.provider_id=p.id
        and active_orders.status not in ('cancelled','refunded')
        and (active_orders.requested_pickup_window_start at time zone 'America/Chicago')::date=v_pickup_date
    ) + v_order.estimated_weight_lbs <= coalesce((
      select workload_override.daily_limit_lbs
      from public.washer_daily_workload_overrides workload_override
      where workload_override.provider_id=p.id and workload_override.pickup_date=v_pickup_date
    ),120)
    and (
      select coalesce(sum(active_orders.estimated_weight_lbs),0)
      from public.orders active_orders
      where active_orders.provider_id=p.id
        and active_orders.status not in ('cancelled','refunded')
        and (active_orders.requested_pickup_window_start at time zone 'America/Chicago')::date=v_pickup_date
    ) + v_order.estimated_weight_lbs <= 200
    and (
      select count(*) from public.orders active_orders
      where active_orders.provider_id=p.id
        and active_orders.status not in ('cancelled','refunded')
        and (active_orders.requested_pickup_window_start at time zone 'America/Chicago')::date=v_pickup_date
    ) < 5
    and not exists (
      select 1 from public.orders same_window
      where same_window.provider_id=p.id
        and same_window.status not in ('cancelled','refunded')
        and same_window.requested_pickup_window_start=v_order.requested_pickup_window_start
    )
  order by 3958.8 * acos(least(1.0,greatest(-1.0,
      sin(radians(v_order.pickup_latitude)) * sin(radians(psl.latitude)) +
      cos(radians(v_order.pickup_latitude)) * cos(radians(psl.latitude)) *
      cos(radians(psl.longitude - v_order.pickup_longitude))
    ))), p.id
  for update of psl skip locked
  limit 1;

  if v_provider_id is null then
    raise exception 'No approved, online, Square-connected washer with sufficient daily capacity is available for this pickup window';
  end if;
  v_commission := round(v_order.subtotal_cents::numeric * v_rate / 10000)::integer;
  update public.orders
  set provider_id=v_provider_id, commission_rate_bps=v_rate,
      commission_cents=v_commission, washer_share_cents=subtotal_cents-v_commission,
      provider_assigned_at=now(), updated_at=now()
  where id=p_order_id;
  update public.payments
  set provider_id=v_provider_id, payment_provider='square',
      platform_fee_cents=v_commission, square_application_fee_cents=v_commission,
      updated_at=now()
  where order_id=p_order_id and status='pending';
  return v_provider_id;
end;
$$;
revoke all on function public.wm_reserve_square_washer(uuid) from public, anon, authenticated;
grant execute on function public.wm_reserve_square_washer(uuid) to service_role;
