-- Reserve pickup capacity only after Stripe confirms the customer payment.
-- Existing pre-payment checkout holds remain supported for older orders.

create or replace function public.wm_reserve_paid_order_pickup_window(
  p_order_id uuid,
  p_customer_id uuid,
  p_pickup_date date,
  p_window_start time without time zone
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_capacity integer;
  v_active_count integer;
  v_window_end time := p_window_start + interval '2 hours';
  v_start_at timestamptz;
  v_end_at timestamptz;
  v_existing public.pickup_window_holds%rowtype;
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    raise exception 'Trusted server role required';
  end if;
  if p_order_id is null or p_customer_id is null or p_pickup_date is null then
    raise exception 'Order, customer, and pickup date are required';
  end if;
  if p_pickup_date < (now() at time zone 'America/Chicago')::date then
    raise exception 'Choose today or a future pickup date';
  end if;
  if p_window_start not in (time '08:00',time '10:00',time '12:00',time '14:00',time '16:00') then
    raise exception 'Choose one of the available two-hour pickup windows';
  end if;
  v_start_at := (p_pickup_date + p_window_start) at time zone 'America/Chicago';
  v_end_at := (p_pickup_date + v_window_end) at time zone 'America/Chicago';
  if v_start_at <= now() then raise exception 'That pickup window has already started'; end if;

  perform pg_advisory_xact_lock(hashtext(p_pickup_date::text || '|' || p_window_start::text));

  perform 1
  from public.orders o
  join public.payments p on p.order_id=o.id
  where o.id=p_order_id and o.customer_id=p_customer_id
    and o.status in ('pending_payment','placed') and o.provider_id is null and p.status='succeeded' and p.payment_provider='stripe'
  for update of o;
  if not found then
    raise exception 'A verified Stripe payment is required before choosing a pickup time';
  end if;

  select * into v_existing
  from public.pickup_window_holds
  where order_id=p_order_id and customer_id=p_customer_id
  for update;
  if found and v_existing.status='confirmed' then
    if v_existing.pickup_date=p_pickup_date and v_existing.window_start=p_window_start then
      return jsonb_build_object('status','confirmed','pickup_date',v_existing.pickup_date,'window_start',v_existing.window_start,'window_end',v_existing.window_end);
    end if;
    raise exception 'This order already has a confirmed pickup time. Contact WashMate to change it.';
  end if;
  if found then
    raise exception 'This order has an existing pickup reservation that needs staff review';
  end if;

  update public.pickup_window_holds
  set status='expired',updated_at=now()
  where pickup_date=p_pickup_date and window_start=p_window_start
    and status='held' and expires_at<=now();

  select max_bookings_per_window into v_capacity
  from public.pickup_window_settings where singleton=true;
  if v_capacity is null then raise exception 'Pickup scheduling is not configured'; end if;

  select count(*) into v_active_count
  from public.pickup_window_holds
  where pickup_date=p_pickup_date and window_start=p_window_start
    and (status='confirmed' or (status='held' and expires_at>now()));
  if v_active_count >= v_capacity then
    raise exception 'That pickup window has just filled. Please choose another available time';
  end if;

  insert into public.pickup_window_holds(
    order_id,customer_id,pickup_date,window_start,window_end,timezone,status,expires_at,confirmed_at
  ) values (
    p_order_id,p_customer_id,p_pickup_date,p_window_start,v_window_end,
    'America/Chicago','confirmed',now(),now()
  );

  update public.orders
  set requested_pickup_window_start=v_start_at,
      requested_pickup_window_end=v_end_at,
      updated_at=now()
  where id=p_order_id and customer_id=p_customer_id and status='pending_payment';

  update public.orders set status='placed',updated_at=now()
  where id=p_order_id and customer_id=p_customer_id and status='pending_payment';

  return jsonb_build_object('status','confirmed','pickup_date',p_pickup_date,'window_start',p_window_start,'window_end',v_window_end);
end;
$function$;

revoke all on function public.wm_reserve_paid_order_pickup_window(uuid,uuid,date,time) from public,anon,authenticated;
grant execute on function public.wm_reserve_paid_order_pickup_window(uuid,uuid,date,time) to service_role;
