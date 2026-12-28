-- Restore Stripe-aware 80/20 contractor accounting after legacy Square migrations.
-- New Stripe payments must create a washer earning and pass the same delivery/refund
-- approval gate as legacy Square payments. This migration is additive and staging-only.

create or replace function public.wm_apply_square_accounting_for_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_contractor_target integer;
  v_washmate_gross_share integer;
  v_estimated_fee integer;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'WashMate order not found'; end if;
  if v_order.provider_id is null then return; end if;
  if v_order.status <> 'pending_payment' then
    raise exception 'Payment accounting can only be prepared before payment';
  end if;
  if coalesce(v_order.estimated_bag_count, 0) < 1 then
    raise exception 'Order is missing a valid bag count; checkout is blocked';
  end if;

  v_contractor_target := round(coalesce(v_order.subtotal_cents, 0) * 0.80)::integer
    + greatest(coalesce(v_order.distance_fee_cents, 0), 0);
  v_washmate_gross_share := round(coalesce(v_order.subtotal_cents, 0) * 0.20)::integer;
  v_estimated_fee := round(coalesce(v_order.total_cents, 0) * 0.029)::integer + 30;

  if v_contractor_target < 0
     or v_washmate_gross_share < v_estimated_fee
     or v_contractor_target + v_estimated_fee > coalesce(v_order.total_cents, 0) then
    raise exception 'Order total is too low to cover the washer allocation and estimated processing cost; checkout blocked';
  end if;

  update public.orders
  set commission_rate_bps = 2000,
      commission_cents = v_washmate_gross_share,
      washer_share_cents = v_contractor_target,
      booking_details = jsonb_set(coalesce(booking_details, '{}'::jsonb),
        '{pricing_version}', to_jsonb('washmate_80_20_split_v1'::text), true),
      updated_at = now()
  where id = p_order_id;

  update public.payments
  set platform_fee_cents = 0,
      square_application_fee_cents = 0,
      washer_target_cents = v_contractor_target,
      stripe_processing_fee_estimated_cents = v_estimated_fee,
      square_processing_fee_estimated_cents = case when payment_provider = 'square' then v_estimated_fee else square_processing_fee_estimated_cents end,
      square_seller_proceeds_variance_cents = null,
      updated_at = now()
  where order_id = p_order_id and payment_provider in ('stripe','square') and status = 'pending';
end;
$$;

revoke all on function public.wm_apply_square_accounting_for_order(uuid) from public, anon, authenticated;
grant execute on function public.wm_apply_square_accounting_for_order(uuid) to service_role;

create or replace function public.wm_square_accounting_before_payment_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_contractor_target integer;
  v_washmate_gross_share integer;
  v_estimated_fee integer;
begin
  if old.provider_id is null and new.provider_id is not null
     and new.payment_provider in ('stripe','square') and new.status = 'pending' then
    select * into v_order from public.orders where id = new.order_id for update;
    if not found or v_order.provider_id is distinct from new.provider_id then
      raise exception 'Payment washer assignment does not match the order';
    end if;
    if v_order.status <> 'pending_payment' then
      raise exception 'Payment assignment is only allowed before payment';
    end if;
    if coalesce(v_order.estimated_bag_count, 0) < 1 then
      raise exception 'Order is missing a valid bag count; checkout is blocked';
    end if;

    v_contractor_target := round(coalesce(v_order.subtotal_cents, 0) * 0.80)::integer
      + greatest(coalesce(v_order.distance_fee_cents, 0), 0);
    v_washmate_gross_share := round(coalesce(v_order.subtotal_cents, 0) * 0.20)::integer;
    v_estimated_fee := round(coalesce(v_order.total_cents, 0) * 0.029)::integer + 30;

    if v_contractor_target < 0 or v_washmate_gross_share < v_estimated_fee
       or v_contractor_target + v_estimated_fee > coalesce(v_order.total_cents, 0) then
      raise exception 'Order total is too low to cover the washer allocation and estimated processing cost; checkout blocked';
    end if;

    update public.orders
    set commission_rate_bps = 2000,
        commission_cents = v_washmate_gross_share,
        washer_share_cents = v_contractor_target,
        booking_details = jsonb_set(coalesce(booking_details, '{}'::jsonb),
          '{pricing_version}', to_jsonb('washmate_80_20_split_v1'::text), true),
        updated_at = now()
    where id = new.order_id;

    new.platform_fee_cents := 0;
    new.square_application_fee_cents := 0;
    new.washer_target_cents := v_contractor_target;
    new.stripe_processing_fee_estimated_cents := v_estimated_fee;
    if new.payment_provider = 'square' then
      new.square_processing_fee_estimated_cents := v_estimated_fee;
      new.square_seller_proceeds_variance_cents := null;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.wm_square_accounting_before_payment_assignment() from public, anon, authenticated;
grant execute on function public.wm_square_accounting_before_payment_assignment() to service_role;

create or replace function public.wm_create_contractor_earning_for_paid_order(p_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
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
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Trusted server role required';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.provider_id is null or not exists (
    select 1 from public.profiles where id = v_order.provider_id and role = 'provider'
  ) then
    raise exception 'Paid WashMate order with an assigned contractor was not found';
  end if;
  if v_order.status in ('cancelled','refunded') then
    raise exception 'A cancelled or refunded order cannot create a contractor earning';
  end if;

  select * into v_payment
  from public.payments
  where order_id = p_order_id and payment_provider in ('stripe','square')
  order by created_at desc
  limit 1
  for update;

  if not found or v_payment.status <> 'succeeded'
     or v_payment.customer_id is distinct from v_order.customer_id
     or v_payment.provider_id is distinct from v_order.provider_id
     or lower(coalesce(v_payment.currency, '')) <> 'usd'
     or v_payment.tip_cents is distinct from coalesce(v_order.tip_cents, 0)
     or v_payment.amount_cents <> v_order.total_cents + coalesce(v_order.tip_cents, 0)
     or (v_payment.payment_provider = 'stripe'
         and (v_payment.stripe_payment_intent_id is null or v_payment.stripe_charge_id is null))
     or (v_payment.payment_provider = 'square' and v_payment.square_payment_id is null) then
    raise exception 'A verified successful payment matching the order, customer, washer, currency, service total, and tip is required';
  end if;

  v_amount := greatest(coalesce(v_order.washer_share_cents,
    round(coalesce(v_order.subtotal_cents, 0) * 0.80)::integer
      + greatest(coalesce(v_order.distance_fee_cents, 0), 0)), 0)
    + greatest(coalesce(v_order.tip_cents, 0), 0);
  if v_amount < 0 or v_amount > v_payment.amount_cents then
    raise exception 'Calculated contractor earnings are invalid for this paid order';
  end if;

  v_pricing_version := coalesce(nullif(v_order.booking_details ->> 'pricing_version', ''),
    'washmate_80_20_split_v1');

  if exists (
    select 1 from public.refund_requests
    where order_id = v_order.id
      and status in ('pending_review','approved','processing','succeeded')
  ) then
    v_initial_status := 'held';
    v_hold_reason := 'Customer refund request is pending or has completed; staff reconciliation required.';
  end if;

  insert into public.contractor_earnings(
    order_id,contractor_id,currency,amount_cents,status,pricing_version,held_reason,tip_cents
  ) values (
    v_order.id,v_order.provider_id,'USD',v_amount,v_initial_status,v_pricing_version,v_hold_reason,
    greatest(coalesce(v_order.tip_cents,0),0)
  )
  on conflict (order_id,contractor_id) where adjustment_of is null
  do nothing returning id into v_earning_id;

  if v_earning_id is null then
    select id into v_earning_id from public.contractor_earnings
    where order_id = v_order.id and contractor_id = v_order.provider_id and adjustment_of is null
    for update;
  else
    insert into public.contractor_earning_events(
      earning_id,event_type,from_status,to_status,amount_cents,reason,idempotency_key,metadata
    ) values (
      v_earning_id,'earning_created',null,v_initial_status,v_amount,
      coalesce(v_hold_reason,'Verified customer payment for WashMate order'),
      'earning-created:' || v_order.id::text,
      jsonb_build_object(
        'payment_id',v_payment.id,
        'payment_provider',v_payment.payment_provider,
        'stripe_payment_intent_id',v_payment.stripe_payment_intent_id,
        'stripe_charge_id',v_payment.stripe_charge_id,
        'square_payment_id',v_payment.square_payment_id,
        'tip_cents',greatest(coalesce(v_order.tip_cents,0),0)
      )
    ) on conflict (idempotency_key) where idempotency_key is not null do nothing;
  end if;
  return v_earning_id;
end;
$function$;

revoke all on function public.wm_create_contractor_earning_for_paid_order(uuid) from public, anon, authenticated;
grant execute on function public.wm_create_contractor_earning_for_paid_order(uuid) to service_role;

create or replace function public.wm_approve_contractor_earning(
  p_earning_id uuid,
  p_admin_id uuid
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_earning public.contractor_earnings%rowtype;
  v_order_status text;
  v_payment public.payments%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Trusted server role required';
  end if;
  if p_admin_id is null or not exists (
    select 1 from public.profiles where id = p_admin_id and role = 'admin'
  ) then
    raise exception 'Administrator approval is required';
  end if;
  perform set_config('request.jwt.claim.sub', p_admin_id::text, true);

  select * into v_earning from public.contractor_earnings
  where id = p_earning_id and status = 'pending' for update;
  if not found then raise exception 'Only pending contractor earnings can be approved'; end if;

  select status into v_order_status from public.orders where id = v_earning.order_id;
  if v_order_status is distinct from 'delivered' then
    raise exception 'Contractor earnings can be approved only after the order is delivered';
  end if;

  select * into v_payment from public.payments
  where order_id = v_earning.order_id and payment_provider in ('stripe','square')
  order by created_at desc limit 1;
  if not found or v_payment.status <> 'succeeded'
     or (v_payment.payment_provider = 'stripe'
         and (v_payment.stripe_payment_intent_id is null or v_payment.stripe_charge_id is null))
     or (v_payment.payment_provider = 'square' and v_payment.square_payment_id is null) then
    raise exception 'Contractor earnings require a fully succeeded, verified customer payment';
  end if;

  if exists (
    select 1 from public.refund_requests
    where order_id = v_earning.order_id
      and status in ('pending_review','approved','processing','succeeded')
  ) or (
    v_payment.payment_provider = 'square' and exists (
      select 1 from public.square_refunds
      where order_id = v_earning.order_id and status in ('PENDING','COMPLETED')
    )
  ) then
    raise exception 'A customer refund is pending or has completed; staff must reconcile it before approving contractor earnings';
  end if;

  update public.contractor_earnings
  set status = 'approved', approved_at = now(), held_reason = null, updated_at = now()
  where id = p_earning_id and status = 'pending';
  return true;
end;
$$;

revoke all on function public.wm_approve_contractor_earning(uuid,uuid) from public, anon, authenticated;
grant execute on function public.wm_approve_contractor_earning(uuid,uuid) to service_role;
