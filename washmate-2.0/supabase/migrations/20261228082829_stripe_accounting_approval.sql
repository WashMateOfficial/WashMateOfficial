-- Stripe staging migration: preserve historical Square records while enabling Stripe-first order accounting.
-- Existing trigger names are retained to avoid breaking deployed trigger dependencies.

create or replace function public.wm_apply_square_accounting_for_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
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

  update public.orders set
    commission_rate_bps = 2000,
    commission_cents = v_washmate_gross_share,
    washer_share_cents = v_contractor_target,
    booking_details = jsonb_set(coalesce(booking_details, '{}'::jsonb), '{pricing_version}',
      to_jsonb('washmate_80_20_split_v1'::text), true),
    updated_at = now()
  where id = p_order_id;

  update public.payments set
    platform_fee_cents = 0,
    washer_target_cents = v_contractor_target,
    stripe_processing_fee_estimated_cents = v_estimated_fee,
    updated_at = now()
  where order_id = p_order_id
    and payment_provider in ('stripe', 'square')
    and status = 'pending';

  -- Keep legacy Square ledger fields populated only for historical Square checkouts.
  update public.payments set
    square_application_fee_cents = 0,
    square_processing_fee_estimated_cents = v_estimated_fee,
    square_seller_proceeds_variance_cents = null,
    updated_at = now()
  where order_id = p_order_id
    and payment_provider = 'square'
    and status = 'pending';
end;
$function$;

create or replace function public.wm_approve_contractor_earning(
  p_earning_id uuid,
  p_admin_id uuid
)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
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

  select * into v_earning
  from public.contractor_earnings
  where id = p_earning_id and status = 'pending'
  for update;
  if not found then
    raise exception 'Only pending contractor earnings can be approved';
  end if;

  select status into v_order_status
  from public.orders where id = v_earning.order_id;
  if v_order_status is distinct from 'delivered' then
    raise exception 'Contractor earnings can be approved only after the order is delivered';
  end if;

  select status into v_payment_status
  from public.payments
  where order_id = v_earning.order_id and payment_provider in ('stripe', 'square')
  order by created_at desc
  limit 1;
  if v_payment_status is distinct from 'succeeded' then
    raise exception 'Contractor earnings require a fully succeeded, unrefunded customer payment';
  end if;

  if exists (
    select 1 from public.refund_requests
    where order_id = v_earning.order_id
      and status in ('pending_review', 'approved', 'processing', 'succeeded')
  ) or exists (
    select 1 from public.square_refunds
    where order_id = v_earning.order_id and status in ('PENDING', 'COMPLETED')
  ) then
    raise exception 'A customer refund is pending or has completed; staff must reconcile it before approving contractor earnings';
  end if;

  update public.contractor_earnings
  set status = 'approved', approved_at = now(), held_reason = null, updated_at = now()
  where id = p_earning_id and status = 'pending';

  return true;
end;
$function$;
