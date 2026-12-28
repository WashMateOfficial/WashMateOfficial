-- Separate WashMate's 35% gross laundry share from Square processing fees.
-- The company merchant receives the full customer payment; no Square application
-- fee or seller proceeds split is used for contractor compensation.

comment on column public.orders.commission_rate_bps is
  'WashMate gross share of the laundry subtotal in basis points; current fixed pricing uses 3500 (35%).';
comment on column public.orders.commission_cents is
  'WashMate gross share of the laundry subtotal before Square processing fees, taxes, and operating expenses.';
comment on column public.orders.washer_share_cents is
  'Contractor target: 65% of laundry subtotal plus the full order pickup/delivery fee.';
comment on column public.payments.platform_fee_cents is
  'Legacy marketplace fee field. WashMate does not charge a Square application fee; this is kept at zero.';
comment on column public.payments.square_application_fee_cents is
  'WashMate does not use Square application fees for contractor compensation; this remains zero.';
comment on column public.payments.washer_target_cents is
  'Contractor amount owed: 65% of laundry subtotal plus the full order pickup/delivery fee.';
comment on column public.payments.square_processing_fee_estimated_cents is
  'Estimated Square processing cost for reconciliation only; not deducted through a Square application fee.';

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
  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'WashMate order not found';
  end if;
  if v_order.provider_id is null then
    return;
  end if;
  if v_order.status <> 'pending_payment' then
    raise exception 'Square accounting can only be prepared before payment';
  end if;
  if coalesce(v_order.estimated_bag_count, 0) < 1 then
    raise exception 'Order is missing a valid bag count; Square checkout is blocked';
  end if;

  v_contractor_target := round(v_order.subtotal_cents * 0.65)::integer
    + greatest(coalesce(v_order.distance_fee_cents, 0), 0);
  v_washmate_gross_share := round(v_order.subtotal_cents * 0.35)::integer;
  v_estimated_fee := round(v_order.total_cents * 0.029)::integer + 30;

  if v_contractor_target < 0 or v_washmate_gross_share < v_estimated_fee then
    raise exception 'Order total is too low to cover contractor earnings and estimated Square processing; checkout blocked';
  end if;

  update public.orders
  set commission_rate_bps = 3500,
      commission_cents = v_washmate_gross_share,
      washer_share_cents = v_contractor_target,
      updated_at = now()
  where id = p_order_id;

  update public.payments
  set platform_fee_cents = 0,
      square_application_fee_cents = 0,
      washer_target_cents = v_contractor_target,
      square_processing_fee_estimated_cents = v_estimated_fee,
      square_seller_proceeds_variance_cents = null,
      updated_at = now()
  where order_id = p_order_id
    and payment_provider = 'square'
    and status = 'pending';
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
     and new.payment_provider = 'square' and new.status = 'pending' then
    select * into v_order
    from public.orders
    where id = new.order_id
    for update;

    if not found or v_order.provider_id is distinct from new.provider_id then
      raise exception 'Square payment washer assignment does not match the order';
    end if;
    if v_order.status <> 'pending_payment' then
      raise exception 'Square payment assignment is only allowed before payment';
    end if;
    if coalesce(v_order.estimated_bag_count, 0) < 1 then
      raise exception 'Order is missing a valid bag count; Square checkout is blocked';
    end if;

    v_contractor_target := round(v_order.subtotal_cents * 0.65)::integer
      + greatest(coalesce(v_order.distance_fee_cents, 0), 0);
    v_washmate_gross_share := round(v_order.subtotal_cents * 0.35)::integer;
    v_estimated_fee := round(v_order.total_cents * 0.029)::integer + 30;

    if v_washmate_gross_share < v_estimated_fee then
      raise exception 'Order total is too low to cover estimated Square processing; checkout blocked';
    end if;

    update public.orders
    set commission_rate_bps = 3500,
        commission_cents = v_washmate_gross_share,
        washer_share_cents = v_contractor_target,
        updated_at = now()
    where id = new.order_id;

    new.platform_fee_cents := 0;
    new.square_application_fee_cents := 0;
    new.washer_target_cents := v_contractor_target;
    new.square_processing_fee_estimated_cents := v_estimated_fee;
    new.square_seller_proceeds_variance_cents := null;
  end if;

  return new;
end;
$$;

revoke all on function public.wm_square_accounting_before_payment_assignment() from public, anon, authenticated;
