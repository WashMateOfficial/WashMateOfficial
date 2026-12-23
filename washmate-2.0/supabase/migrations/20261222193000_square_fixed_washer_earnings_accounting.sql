-- Fixed washer earnings and Square fee reconciliation.
-- Washer target is $24 per bag plus one zone/travel amount per order.
-- The actual Square processing fee is recorded after capture; any variance from
-- the estimate is retained explicitly for reconciliation.

alter table public.payments
  add column if not exists washer_target_cents integer,
  add column if not exists square_processing_fee_estimated_cents integer,
  add column if not exists square_seller_proceeds_variance_cents integer;

comment on column public.payments.washer_target_cents is
  'Target seller proceeds: $24 per estimated bag plus one order-level distance/zone fee.';
comment on column public.payments.square_processing_fee_estimated_cents is
  'Pre-checkout estimate using Square Online API planning rate 2.9% + $0.30; actual fee is square_processing_fee_cents.';
comment on column public.payments.square_seller_proceeds_variance_cents is
  'Actual Square seller proceeds minus washer_target_cents; nonzero amounts require reconciliation.';

create or replace function public.wm_apply_square_accounting_for_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_target integer;
  v_estimated_fee integer;
  v_app_fee integer;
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

  -- Travel/zone compensation is per order, not per bag.
  v_target := (v_order.estimated_bag_count * 2400)
    + greatest(coalesce(v_order.distance_fee_cents, 0), 0);

  -- Square Online API planning estimate. Actual processing fee is saved from
  -- Square's completed payment response and compared to this estimate.
  v_estimated_fee := round(v_order.total_cents * 0.029)::integer + 30;
  v_app_fee := v_order.total_cents - v_target - v_estimated_fee;

  if v_target < 0 or v_app_fee < 0 then
    raise exception 'Order total is too low to cover washer earnings and estimated Square processing; checkout blocked';
  end if;

  update public.orders
  set commission_rate_bps = 0,
      commission_cents = v_app_fee,
      washer_share_cents = v_target,
      updated_at = now()
  where id = p_order_id;

  update public.payments
  set platform_fee_cents = v_app_fee,
      square_application_fee_cents = v_app_fee,
      washer_target_cents = v_target,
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

create or replace function public.wm_square_accounting_after_order_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.wm_apply_square_accounting_for_order(new.id);
  return new;
end;
$$;

drop trigger if exists wm_square_accounting_after_order_assignment on public.orders;
create trigger wm_square_accounting_after_order_assignment
after update of provider_id on public.orders
for each row
when (old.provider_id is null and new.provider_id is not null)
execute function public.wm_square_accounting_after_order_assignment();

create or replace function public.wm_square_accounting_before_payment_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_target integer;
  v_estimated_fee integer;
  v_app_fee integer;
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

    if coalesce(v_order.estimated_bag_count, 0) < 1 then
      raise exception 'Order is missing a valid bag count; Square checkout is blocked';
    end if;

    v_target := (v_order.estimated_bag_count * 2400)
      + greatest(coalesce(v_order.distance_fee_cents, 0), 0);
    v_estimated_fee := round(v_order.total_cents * 0.029)::integer + 30;
    v_app_fee := v_order.total_cents - v_target - v_estimated_fee;

    if v_app_fee < 0 then
      raise exception 'Order total is too low to cover washer earnings and estimated Square processing; checkout blocked';
    end if;

    update public.orders
    set commission_rate_bps = 0,
        commission_cents = v_app_fee,
        washer_share_cents = v_target,
        updated_at = now()
    where id = new.order_id;

    new.platform_fee_cents := v_app_fee;
    new.square_application_fee_cents := v_app_fee;
    new.washer_target_cents := v_target;
    new.square_processing_fee_estimated_cents := v_estimated_fee;
    new.square_seller_proceeds_variance_cents := null;
  end if;

  return new;
end;
$$;

drop trigger if exists wm_square_accounting_before_payment_assignment on public.payments;
create trigger wm_square_accounting_before_payment_assignment
before update of provider_id on public.payments
for each row
execute function public.wm_square_accounting_before_payment_assignment();
