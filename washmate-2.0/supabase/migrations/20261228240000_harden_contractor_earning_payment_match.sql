-- Bind every contractor earning to the exact paid WashMate order and its
-- assigned contractor. This also makes repeated webhook delivery idempotent.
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

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;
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
  where order_id = p_order_id and payment_provider = 'square'
  order by created_at desc
  limit 1
  for update;
  if not found
     or v_payment.status <> 'succeeded'
     or v_payment.square_payment_id is null
     or v_payment.customer_id is distinct from v_order.customer_id
     or v_payment.provider_id is distinct from v_order.provider_id
     or lower(coalesce(v_payment.currency, '')) <> 'usd'
     or v_payment.amount_cents <> v_order.total_cents then
    raise exception 'A verified Square payment matching the order, customer, contractor, currency, and amount is required';
  end if;

  v_amount := round(v_order.subtotal_cents * 0.65)::integer
    + greatest(coalesce(v_order.distance_fee_cents, 0), 0);
  if v_amount < 0 or v_amount > v_payment.amount_cents then
    raise exception 'Calculated contractor earnings are invalid for this paid order';
  end if;

  v_pricing_version := coalesce(
    nullif(v_order.booking_details ->> 'pricing_version', ''),
    'washmate_contractor_split_65_percent_plus_pickup_fee_v1'
  );

  if exists (
    select 1 from public.refund_requests
    where order_id = v_order.id
      and status in ('pending_review','approved','processing','succeeded')
  ) then
    v_initial_status := 'held';
    v_hold_reason := 'Customer refund request is pending or has completed; staff reconciliation required.';
  end if;

  insert into public.contractor_earnings(
    order_id, contractor_id, currency, amount_cents, status, pricing_version, held_reason
  ) values (
    v_order.id, v_order.provider_id, 'USD', v_amount, v_initial_status, v_pricing_version, v_hold_reason
  )
  on conflict (order_id, contractor_id) where adjustment_of is null do nothing
  returning id into v_earning_id;

  if v_earning_id is null then
    select id into v_earning_id
    from public.contractor_earnings
    where order_id = v_order.id
      and contractor_id = v_order.provider_id
      and adjustment_of is null
    for update;
  else
    insert into public.contractor_earning_events(
      earning_id, event_type, from_status, to_status, amount_cents,
      reason, idempotency_key, metadata
    ) values (
      v_earning_id, 'earning_created', null, v_initial_status, v_amount,
      coalesce(v_hold_reason, 'Square payment verified for WashMate order'),
      'earning-created:' || v_order.id::text,
      jsonb_build_object('payment_id', v_payment.id, 'square_payment_id', v_payment.square_payment_id)
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing;
  end if;

  return v_earning_id;
end;
$$;

revoke all on function public.wm_create_contractor_earning_for_paid_order(uuid) from public, anon, authenticated;
grant execute on function public.wm_create_contractor_earning_for_paid_order(uuid) to service_role;
