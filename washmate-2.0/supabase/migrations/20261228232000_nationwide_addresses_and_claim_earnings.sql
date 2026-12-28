-- Nationwide U.S. address validation and correct post-claim earning creation.
-- Washer earnings are created only after a verified paid order is successfully claimed.
-- Test orders never create contractor earnings or payout records.

create or replace function public.wm_create_checkout_order(
  p_customer_id uuid,
  p_service_type text,
  p_bag_count integer,
  p_bag_fill text,
  p_contact jsonb,
  p_pickup_address jsonb,
  p_estimated_latitude double precision default null,
  p_estimated_longitude double precision default null,
  p_pickup_notes text default null,
  p_laundry_notes text default null,
  p_includes_bedding boolean default false,
  p_includes_comforter boolean default false
)
returns table(order_id uuid, payment_id uuid, order_number bigint, amount_cents integer, estimated_weight_lbs numeric)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_customer_id uuid := p_customer_id;
  v_pounds_per_bag numeric;
  v_weight numeric;
  v_laundry_cents integer;
  v_distance_cents integer := 599;
  v_total_cents integer;
  v_order_id uuid;
  v_payment_id uuid;
  v_order_number bigint;
  v_load_category text;
  v_washmate_share integer;
  v_washer_share integer;
  v_estimated_stripe_fee integer;
  v_state text := upper(coalesce(nullif(trim(p_pickup_address->>'stateCode'), ''), nullif(trim(p_pickup_address->>'state'), ''), ''));
  v_zip text := coalesce(p_pickup_address->>'zip','');
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Trusted server role required'; end if;
  if v_customer_id is null then raise exception 'Customer id required'; end if;
  if p_service_type not in ('wash-fold','mixed') then raise exception 'This service requires a custom quote and cannot be checked out yet'; end if;
  if p_bag_count is null or p_bag_count < 1 then raise exception 'Bag count must be at least 1'; end if;
  if p_bag_count > 3 then raise exception 'Orders of 4 or more bags require a custom quote'; end if;
  if p_bag_fill not in ('light','typical','heavy') then raise exception 'Invalid bag fill selection'; end if;
  if coalesce(trim(p_contact->>'firstName'),'')='' or coalesce(trim(p_contact->>'lastName'),'')='' or coalesce(trim(p_contact->>'email'),'')='' or coalesce(trim(p_contact->>'phone'),'')='' then raise exception 'Customer contact details are required'; end if;
  if coalesce(trim(p_pickup_address->>'address'),'')='' or coalesce(trim(p_pickup_address->>'city'),'')='' or coalesce(trim(p_pickup_address->>'state'),'')='' or v_zip !~ '^[0-9]{5}$' then raise exception 'Complete pickup address with a five-digit ZIP is required'; end if;
  if v_state not in (
    'AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA',
    'KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM',
    'NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA',
    'WV','WI','WY'
  ) then
    raise exception 'Enter a valid U.S. state or District of Columbia';
  end if;

  v_pounds_per_bag := case p_bag_fill when 'light' then 11 when 'typical' then 13.5 when 'heavy' then 15.5 end;
  v_weight := p_bag_count * v_pounds_per_bag;
  v_laundry_cents := case p_bag_count when 1 then 2500 when 2 then 3500 when 3 then 4500 else null end;
  v_total_cents := v_laundry_cents + v_distance_cents;
  v_load_category := case when p_includes_comforter then 'comforter' when p_includes_bedding then 'bulky_bedding' else 'standard' end;
  v_washmate_share := round(v_laundry_cents * 0.20)::integer;
  -- The washer's 80% laundry share includes the full pickup/delivery distance fee.
  v_washer_share := round(v_laundry_cents * 0.80)::integer + v_distance_cents;
  v_estimated_stripe_fee := round(v_total_cents * 0.029)::integer + 30;

  insert into public.orders(
    customer_id,status,pickup_address,delivery_address,customer_notes,
    subtotal_cents,tax_cents,platform_fee_cents,total_cents,currency,
    pickup_latitude,pickup_longitude,minimum_washer_capacity_lbs,load_category,requires_bedding_support,
    requires_comforter_support,service_type,estimated_weight_lbs,
    estimated_bag_count,distance_fee_cents,booking_details,
    commission_rate_bps,commission_cents,washer_share_cents,tip_cents
  )
  values(
    v_customer_id,'pending_payment',p_pickup_address,p_pickup_address,
    nullif(trim(concat_ws(E'\n',p_pickup_notes,p_laundry_notes)),''),
    v_laundry_cents,0,0,v_total_cents,'usd',null,null,ceil(v_weight)::integer,v_load_category,
    coalesce(p_includes_bedding,false),coalesce(p_includes_comforter,false),
    p_service_type,v_weight,p_bag_count,v_distance_cents,
    jsonb_build_object(
      'contact',p_contact,'bag_fill',p_bag_fill,
      'fulfillment_mode','washer_claim_broadcast',
      'assignment_status','awaiting_payment_then_washer_claim',
      'pricing_version','washmate_80_20_split_v1',
      'tax_status','tax_configuration_pending_review'
    ),
    2000,v_washmate_share,v_washer_share,0
  )
  returning id,orders.order_number into v_order_id,v_order_number;

  insert into public.payments(
    order_id,customer_id,provider_id,amount_cents,currency,status,
    platform_fee_cents,payment_provider,stripe_processing_fee_estimated_cents,tip_cents,washer_target_cents
  )
  values(v_order_id,v_customer_id,null,v_total_cents,'usd','pending',0,'stripe',v_estimated_stripe_fee,0,v_washer_share)
  returning id into v_payment_id;

  return query select v_order_id,v_payment_id,v_order_number,v_total_cents,v_weight;
end;
$function$;

create or replace function private.wm_create_contractor_earning_for_paid_order_impl(p_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_order public.orders%rowtype;
  v_payment public.payments%rowtype;
  v_amount integer;
  v_pricing_version text;
  v_initial_status text := 'pending';
  v_hold_reason text;
  v_earning_id uuid;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.provider_id is null or not exists (
    select 1 from public.profiles where id = v_order.provider_id and role = 'provider'
  ) then raise exception 'Paid WashMate order with an assigned washer was not found'; end if;
  if v_order.is_test then raise exception 'Test orders cannot create contractor earnings'; end if;
  if v_order.status in ('cancelled','refunded') then raise exception 'A cancelled or refunded order cannot create a contractor earning'; end if;

  select * into v_payment from public.payments
  where order_id = p_order_id and payment_provider = 'stripe'
  order by created_at desc limit 1 for update;
  if not found or v_payment.status <> 'succeeded'
     or v_payment.customer_id is distinct from v_order.customer_id
     or v_payment.provider_id is distinct from v_order.provider_id
     or lower(coalesce(v_payment.currency, '')) <> 'usd'
     or v_payment.amount_cents <> v_order.total_cents + greatest(coalesce(v_order.tip_cents, 0), 0)
     or coalesce(v_payment.tip_cents, 0) <> greatest(coalesce(v_order.tip_cents, 0), 0)
     or v_payment.stripe_payment_intent_id is null
     or v_payment.stripe_charge_id is null then
    raise exception 'A verified Stripe payment matching the order, customer, washer, currency, and amount is required';
  end if;

  -- washer_share_cents already contains 80% of laundry plus 100% of distance fees.
  -- Tips are added separately and are passed through at 100%.
  v_amount := greatest(coalesce(v_order.washer_share_cents, 0), 0)
    + greatest(coalesce(v_order.tip_cents, 0), 0);
  if v_amount < 0 or v_amount > v_payment.amount_cents then
    raise exception 'Calculated washer earnings are invalid for this paid order';
  end if;

  v_pricing_version := coalesce(nullif(v_order.booking_details ->> 'pricing_version', ''), 'washmate_80_20_split_v1');
  if exists (
    select 1 from public.refund_requests
    where order_id = v_order.id and status in ('pending_review','approved','processing','succeeded')
  ) then
    v_initial_status := 'held';
    v_hold_reason := 'Customer refund request is pending or has completed; staff reconciliation required.';
  end if;

  insert into public.contractor_earnings(order_id,contractor_id,currency,amount_cents,status,pricing_version,held_reason,tip_cents)
  values (v_order.id,v_order.provider_id,'USD',v_amount,v_initial_status,v_pricing_version,v_hold_reason,greatest(coalesce(v_order.tip_cents,0),0))
  on conflict (order_id,contractor_id) where adjustment_of is null do nothing
  returning id into v_earning_id;

  if v_earning_id is null then
    select id into v_earning_id from public.contractor_earnings
    where order_id = v_order.id and contractor_id = v_order.provider_id and adjustment_of is null for update;
  else
    insert into public.contractor_earning_events(earning_id,event_type,from_status,to_status,amount_cents,reason,idempotency_key,metadata)
    values (
      v_earning_id,'earning_created',null,v_initial_status,v_amount,
      coalesce(v_hold_reason,'Verified Stripe customer payment for WashMate order'),
      'earning-created:' || v_order.id::text,
      jsonb_build_object('payment_id',v_payment.id,'payment_provider','stripe',
        'stripe_payment_intent_id',v_payment.stripe_payment_intent_id,
        'stripe_charge_id',v_payment.stripe_charge_id,
        'distance_fee_cents',greatest(coalesce(v_order.distance_fee_cents,0),0),
        'tip_cents',greatest(coalesce(v_order.tip_cents,0),0))
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing;
  end if;
  return v_earning_id;
end;
$function$;

revoke all on function private.wm_create_contractor_earning_for_paid_order_impl(uuid) from public, anon, authenticated;

create or replace function public.wm_create_contractor_earning_for_paid_order(p_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Trusted server role required';
  end if;
  return private.wm_create_contractor_earning_for_paid_order_impl(p_order_id);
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

  if not coalesce(v_order.is_test, false) then
    perform private.wm_create_contractor_earning_for_paid_order_impl(p_order_id);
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
