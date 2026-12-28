-- Retire Square from active WashMate payment logic.
-- Historical payment rows and already-applied migration files are intentionally preserved.
-- New customer payments, refund reservations, and contractor earnings are Stripe-only.

create or replace function public.wm_create_contractor_earning_for_paid_order(p_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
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
  where order_id = p_order_id and payment_provider = 'stripe'
  order by created_at desc
  limit 1 for update;

  if not found or v_payment.status <> 'succeeded'
     or v_payment.stripe_payment_intent_id is null
     or v_payment.stripe_charge_id is null
     or v_payment.customer_id is distinct from v_order.customer_id
     or v_payment.provider_id is distinct from v_order.provider_id
     or lower(coalesce(v_payment.currency, '')) <> 'usd'
     or v_payment.amount_cents <> v_order.total_cents + greatest(coalesce(v_order.tip_cents,0),0)
     or coalesce(v_payment.tip_cents,0) <> greatest(coalesce(v_order.tip_cents,0),0) then
    raise exception 'A verified successful Stripe payment matching the order, customer, washer, currency, and amount is required';
  end if;

  -- 80% of the service price, plus separately disclosed distance compensation,
  -- plus 100% of the optional washer tip.
  v_amount := greatest(coalesce(v_order.washer_share_cents, 0), 0)
    + greatest(coalesce(v_order.tip_cents, 0), 0);
  if v_amount < 0 or v_amount > v_payment.amount_cents then
    raise exception 'Calculated contractor earnings are invalid for this paid order';
  end if;

  v_pricing_version := coalesce(nullif(v_order.booking_details ->> 'pricing_version', ''), 'washmate_80_20_split_v1');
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
  on conflict (order_id,contractor_id) where adjustment_of is null do nothing
  returning id into v_earning_id;

  if v_earning_id is null then
    select id into v_earning_id from public.contractor_earnings
    where order_id = v_order.id and contractor_id = v_order.provider_id and adjustment_of is null
    for update;
  else
    insert into public.contractor_earning_events(
      earning_id,event_type,from_status,to_status,amount_cents,reason,idempotency_key,metadata
    ) values (
      v_earning_id,'earning_created',null,v_initial_status,v_amount,
      coalesce(v_hold_reason,'Verified Stripe customer payment for WashMate order'),
      'earning-created:' || v_order.id::text,
      jsonb_build_object(
        'payment_id',v_payment.id,
        'payment_provider','stripe',
        'stripe_payment_intent_id',v_payment.stripe_payment_intent_id,
        'stripe_charge_id',v_payment.stripe_charge_id,
        'tip_cents',greatest(coalesce(v_order.tip_cents,0),0)
      )
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing;
  end if;

  return v_earning_id;
end;
$$;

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
  v_payment_status text;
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

  select status into v_payment_status from public.payments
  where order_id = v_earning.order_id and payment_provider = 'stripe'
  order by created_at desc limit 1;
  if v_payment_status is distinct from 'succeeded' then
    raise exception 'Contractor earnings require a fully succeeded Stripe payment';
  end if;

  if exists (
    select 1 from public.refund_requests
    where order_id = v_earning.order_id
      and status in ('pending_review','approved','processing','succeeded')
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

create or replace function public.wm_reserve_refund_request(
  p_ticket_id uuid,
  p_payment_id uuid,
  p_order_id uuid,
  p_customer_id uuid,
  p_requested_amount_cents integer,
  p_reason text
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.payments%rowtype;
  v_reserved bigint;
  v_refund_id uuid;
begin
  if p_requested_amount_cents is null or p_requested_amount_cents <= 0
     or p_reason is null or length(p_reason) < 5 then
    raise exception 'Invalid refund request details';
  end if;

  select * into v_payment from public.payments
  where id = p_payment_id and order_id = p_order_id and customer_id = p_customer_id
  for update;

  if not found or v_payment.payment_provider <> 'stripe'
     or v_payment.status not in ('succeeded','partially_refunded')
     or v_payment.stripe_payment_intent_id is null then
    raise exception 'Payment is not eligible for a Stripe refund request';
  end if;

  select coalesce(sum(r.requested_amount_cents),0) into v_reserved
  from public.refund_requests r
  where r.payment_id = p_payment_id
    and r.status in ('pending_review','approved','processing','succeeded')
    and r.stripe_refund_id is null;

  if p_requested_amount_cents > v_payment.amount_cents - v_reserved then
    raise exception 'Requested refund exceeds the remaining refundable amount';
  end if;

  insert into public.refund_requests(
    ticket_id,payment_id,order_id,customer_id,requested_amount_cents,reason,status
  ) values (
    p_ticket_id,p_payment_id,p_order_id,p_customer_id,p_requested_amount_cents,p_reason,'pending_review'
  ) returning id into v_refund_id;

  return v_refund_id;
end;
$$;

revoke all on function public.wm_reserve_refund_request(uuid,uuid,uuid,uuid,integer,text) from public, anon, authenticated;
grant execute on function public.wm_reserve_refund_request(uuid,uuid,uuid,uuid,integer,text) to service_role;


-- Replace legacy assignment accounting triggers with Stripe-only 80/20 accounting.
drop trigger if exists wm_square_accounting_after_order_assignment on public.orders;
drop trigger if exists wm_square_accounting_before_payment_assignment on public.payments;

drop function if exists public.wm_square_accounting_after_order_assignment();
drop function if exists public.wm_apply_square_accounting_for_order(uuid);
drop function if exists public.wm_square_accounting_before_payment_assignment();

create or replace function public.wm_stripe_accounting_after_order_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_washer_share integer;
  v_washmate_share integer;
begin
  if old.provider_id is null and new.provider_id is not null then
    if new.status <> 'pending_payment' or coalesce(new.estimated_bag_count,0) < 1 then
      raise exception 'Order is not eligible for Stripe washer assignment';
    end if;
    v_washer_share := round(new.subtotal_cents * 0.80)::integer
      + greatest(coalesce(new.distance_fee_cents,0),0);
    v_washmate_share := round(new.subtotal_cents * 0.20)::integer;
    update public.orders
      set commission_rate_bps = 2000,
          commission_cents = v_washmate_share,
          washer_share_cents = v_washer_share,
          updated_at = now()
    where id = new.id;
  end if;
  return new;
end;
$$;

create trigger wm_stripe_accounting_after_order_assignment
after update of provider_id on public.orders
for each row
when (old.provider_id is null and new.provider_id is not null)
execute function public.wm_stripe_accounting_after_order_assignment();

create or replace function public.wm_stripe_accounting_before_payment_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_washer_share integer;
  v_washmate_share integer;
  v_estimated_fee integer;
begin
  if old.provider_id is null and new.provider_id is not null
     and new.payment_provider = 'stripe' and new.status = 'pending' then
    select * into v_order from public.orders where id = new.order_id for update;
    if not found or v_order.provider_id is distinct from new.provider_id
       or v_order.status <> 'pending_payment'
       or coalesce(v_order.estimated_bag_count,0) < 1 then
      raise exception 'Stripe payment washer assignment does not match an eligible order';
    end if;
    v_washer_share := round(v_order.subtotal_cents * 0.80)::integer
      + greatest(coalesce(v_order.distance_fee_cents,0),0);
    v_washmate_share := round(v_order.subtotal_cents * 0.20)::integer;
    v_estimated_fee := round(v_order.total_cents * 0.029)::integer + 30;
    if v_washer_share < 0 or v_washmate_share < v_estimated_fee then
      raise exception 'Order total is too low to cover estimated Stripe processing; checkout blocked';
    end if;
    update public.orders
      set commission_rate_bps = 2000,
          commission_cents = v_washmate_share,
          washer_share_cents = v_washer_share,
          updated_at = now()
    where id = new.order_id;
    new.platform_fee_cents := 0;
    new.washer_target_cents := v_washer_share;
    new.stripe_processing_fee_estimated_cents := v_estimated_fee;
  end if;
  return new;
end;
$$;

create trigger wm_stripe_accounting_before_payment_assignment
before update of provider_id on public.payments
for each row
execute function public.wm_stripe_accounting_before_payment_assignment();

revoke all on function public.wm_stripe_accounting_after_order_assignment() from public, anon, authenticated;
revoke all on function public.wm_stripe_accounting_before_payment_assignment() from public, anon, authenticated;
grant execute on function public.wm_stripe_accounting_after_order_assignment() to service_role;
grant execute on function public.wm_stripe_accounting_before_payment_assignment() to service_role;
