-- Persist a complete, order-specific pricing estimate for every standard WashMate order.
-- Uses the owner-approved $25/$35/$45 bag tiers and 65/35 laundry split.
-- The washer receives 65% of laundry subtotal plus the full $5.99 pickup/delivery fee.
-- WashMate's estimated Square application fee is its remaining amount after estimated
-- processing (2.9% + $0.30). Actual processor fees are reconciled after capture.

create or replace function public.wm_populate_order_pricing_snapshot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pickup_fee integer;
  v_washer_target integer;
  v_processing_estimate integer;
  v_application_fee integer;
begin
  -- Only apply this pricing contract to orders that carry the bag-count estimate.
  if coalesce(new.estimated_bag_count, 0) < 1 then
    return new;
  end if;

  v_pickup_fee := greatest(coalesce(new.distance_fee_cents, 0), 0);
  v_washer_target := round(new.subtotal_cents * 0.65)::integer + v_pickup_fee;
  v_processing_estimate := round(new.total_cents * 0.029)::integer + 30;
  v_application_fee := new.total_cents - v_washer_target - v_processing_estimate;

  if v_application_fee < 0 then
    raise exception 'Order pricing estimate cannot cover washer earnings and estimated Square processing';
  end if;

  new.commission_rate_bps := 0;
  new.commission_cents := v_application_fee;
  new.washer_share_cents := v_washer_target;
  new.booking_details := coalesce(new.booking_details, '{}'::jsonb)
    || jsonb_build_object(
      'pricing_snapshot',
      jsonb_build_object(
        'pricing_version', 'washfold_bag_tiers_25_35_45_pickup_5_99_v4',
        'currency', 'USD',
        'bag_count', new.estimated_bag_count,
        'estimated_weight_lbs', new.estimated_weight_lbs,
        'laundry_subtotal_cents', new.subtotal_cents,
        'pickup_delivery_fee_cents', v_pickup_fee,
        'tax_cents', coalesce(new.tax_cents, 0),
        'customer_total_cents', new.total_cents,
        'washer_earnings_estimate_cents', v_washer_target,
        'washmate_gross_share_cents', round(new.subtotal_cents * 0.35)::integer,
        'square_processing_fee_estimate_cents', v_processing_estimate,
        'washmate_estimated_application_fee_cents', v_application_fee,
        'estimate_status', 'estimated_before_scale_weight_and_tax_review'
      )
    );

  return new;
end;
$$;

revoke all on function public.wm_populate_order_pricing_snapshot() from public, anon, authenticated;

drop trigger if exists wm_populate_order_pricing_snapshot on public.orders;
create trigger wm_populate_order_pricing_snapshot
before insert on public.orders
for each row
execute function public.wm_populate_order_pricing_snapshot();

create or replace function public.wm_populate_payment_pricing_estimate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_processing_estimate integer;
begin
  select * into v_order
  from public.orders
  where id = new.order_id;

  if not found or coalesce(v_order.estimated_bag_count, 0) < 1 then
    return new;
  end if;

  v_processing_estimate := round(v_order.total_cents * 0.029)::integer + 30;

  new.amount_cents := v_order.total_cents;
  new.platform_fee_cents := v_order.commission_cents;
  new.square_application_fee_cents := v_order.commission_cents;
  new.washer_target_cents := v_order.washer_share_cents;
  new.square_processing_fee_estimated_cents := v_processing_estimate;

  return new;
end;
$$;

revoke all on function public.wm_populate_payment_pricing_estimate() from public, anon, authenticated;

drop trigger if exists wm_populate_payment_pricing_estimate on public.payments;
create trigger wm_populate_payment_pricing_estimate
before insert on public.payments
for each row
when (new.payment_provider = 'square')
execute function public.wm_populate_payment_pricing_estimate();

comment on function public.wm_populate_order_pricing_snapshot() is
  'Snapshots the approved bag-tier customer estimate and washer/platform split on every new bag-count order.';
comment on function public.wm_populate_payment_pricing_estimate() is
  'Copies the order pricing snapshot into its pending Square payment record at creation.';
