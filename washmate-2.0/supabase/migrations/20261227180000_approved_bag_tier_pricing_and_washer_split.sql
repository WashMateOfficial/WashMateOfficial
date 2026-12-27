-- WashMate owner-approved bag pricing: $25 / $35 / $45 for 1 / 2 / 3 bags.
-- Washer earns 65% of laundry subtotal plus the full $5.99 pickup/delivery fee.
-- Four or more bags require a custom quote and cannot enter standard checkout.
-- This migration is additive and is not applied to any database by this change.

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
set search_path = ''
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
  v_state text := upper(coalesce(p_pickup_address->>'stateCode', p_pickup_address->>'state',''));
  v_zip text := coalesce(p_pickup_address->>'zip','');
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Trusted server role required'; end if;
  if v_customer_id is null then raise exception 'Customer id required'; end if;
  if p_service_type not in ('wash-fold','mixed') then raise exception 'This service requires a custom quote and cannot be checked out yet'; end if;
  if p_bag_count is null or p_bag_count < 1 then raise exception 'Bag count must be at least 1'; end if;
  if p_bag_count > 3 then raise exception 'Orders of 4 or more bags require a custom quote'; end if;
  if p_bag_fill not in ('light','typical','heavy') then raise exception 'Invalid bag fill selection'; end if;
  if coalesce(trim(p_contact->>'firstName'),'')='' or coalesce(trim(p_contact->>'lastName'),'')='' or coalesce(trim(p_contact->>'email'),'')='' or coalesce(trim(p_contact->>'phone'),'')='' then raise exception 'Customer contact details are required'; end if;
  if coalesce(trim(p_pickup_address->>'address'),'')='' or coalesce(trim(p_pickup_address->>'city'),'')='' or coalesce(trim(p_pickup_address->>'state'),'')='' or v_zip !~ '^\d{5}$' then raise exception 'Complete pickup address with a five-digit ZIP is required'; end if;
  if v_state not in ('MO','KS','MISSOURI','KANSAS') then raise exception 'WashMate currently serves the Kansas City metro in Missouri and Kansas'; end if;
  v_pounds_per_bag := case p_bag_fill when 'light' then 11 when 'typical' then 13.5 when 'heavy' then 15.5 end;
  v_weight := p_bag_count * v_pounds_per_bag;
  v_laundry_cents := case p_bag_count when 1 then 2500 when 2 then 3500 when 3 then 4500 else null end;
  v_total_cents := v_laundry_cents + v_distance_cents;
  v_load_category := case when p_includes_comforter then 'comforter' when p_includes_bedding then 'bedding' else 'standard' end;

  insert into public.orders(
    customer_id,status,pickup_address,delivery_address,customer_notes,
    subtotal_cents,tax_cents,platform_fee_cents,total_cents,currency,
    pickup_latitude,pickup_longitude,minimum_washer_capacity_lbs,load_category,requires_bedding_support,
    requires_comforter_support,service_type,estimated_weight_lbs,
    estimated_bag_count,distance_fee_cents,booking_details,
    commission_rate_bps,commission_cents,washer_share_cents
  )
  values(
    v_customer_id,'pending_payment',p_pickup_address,p_pickup_address,
    nullif(trim(concat_ws(E'\\n',p_pickup_notes,p_laundry_notes)),''),
    v_laundry_cents,0,0,v_total_cents,'usd',null,null,ceil(v_weight)::integer,v_load_category,
    coalesce(p_includes_bedding,false),coalesce(p_includes_comforter,false),
    p_service_type,v_weight,p_bag_count,v_distance_cents,
    jsonb_build_object(
      'contact',p_contact,'bag_fill',p_bag_fill,
      'fulfillment_mode','admin_assigned',
      'assignment_status','awaiting_admin_assignment',
      'pricing_version','washfold_bag_tiers_25_35_45_pickup_5_99_v3',
      'tax_status','tax_configuration_pending_review'
    ),0,0,0
  )
  returning id,orders.order_number into v_order_id,v_order_number;

  insert into public.payments(
    order_id,customer_id,provider_id,amount_cents,currency,status,
    platform_fee_cents,payment_provider,square_application_fee_cents
  )
  values(v_order_id,v_customer_id,null,v_total_cents,'usd','pending',0,'square',0)
  returning id into v_payment_id;

  return query select v_order_id,v_payment_id,v_order_number,v_total_cents,v_weight;
end;
$function$;

-- Fixed washer earnings and Square fee reconciliation.
-- Washer target is 65% of laundry subtotal plus the full order-level pickup/delivery fee.
-- The actual Square processing fee is recorded after capture; any variance from
-- the estimate is retained explicitly for reconciliation.

alter table public.payments
  add column if not exists washer_target_cents integer,
  add column if not exists square_processing_fee_estimated_cents integer,
  add column if not exists square_seller_proceeds_variance_cents integer;

comment on column public.payments.washer_target_cents is
  'Target seller proceeds: 65% of laundry subtotal plus the full order-level pickup/delivery fee.';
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

  -- Washer receives 65% of laundry subtotal plus the full per-order pickup/delivery fee.
  v_target := round(v_order.subtotal_cents * 0.65)::integer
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

    v_target := round(v_order.subtotal_cents * 0.65)::integer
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

