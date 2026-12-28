-- WashMate staging Stripe Connect marketplace migration.
-- New orders use Stripe Checkout on the WashMate platform account. Washer transfers
-- are separate, delayed until delivered-order approval, and released through Connect.

alter table public.orders
  add column if not exists tip_cents integer not null default 0;

alter table public.payments
  add column if not exists stripe_charge_id text,
  add column if not exists stripe_processing_fee_estimated_cents integer not null default 0,
  add column if not exists stripe_processing_fee_actual_cents integer,
  add column if not exists stripe_transfer_group text,
  add column if not exists tip_cents integer not null default 0;

alter table public.contractor_earnings
  add column if not exists tip_cents integer not null default 0,
  add column if not exists stripe_transfer_id text,
  add column if not exists stripe_reversed_cents integer not null default 0;

create unique index if not exists payments_stripe_charge_id_key
  on public.payments(stripe_charge_id) where stripe_charge_id is not null;
create unique index if not exists contractor_earnings_stripe_transfer_id_key
  on public.contractor_earnings(stripe_transfer_id) where stripe_transfer_id is not null;

create table if not exists public.payment_checkout_sessions (
  token_hash text primary key check (length(token_hash) = 64),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  customer_id uuid not null references public.profiles(id) on delete restrict,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.payment_checkout_sessions enable row level security;
revoke all on public.payment_checkout_sessions from public, anon, authenticated;
grant all on public.payment_checkout_sessions to service_role;

create table if not exists public.stripe_connected_accounts (
  provider_id uuid primary key references public.profiles(id) on delete restrict,
  stripe_account_id text not null unique,
  account_status text not null default 'onboarding_required',
  transfers_status text not null default 'pending',
  requirements_currently_due jsonb not null default '[]'::jsonb,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.stripe_connected_accounts enable row level security;
revoke all on public.stripe_connected_accounts from public, anon, authenticated;
grant all on public.stripe_connected_accounts to service_role;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'orders_tip_cents_check') then
    alter table public.orders add constraint orders_tip_cents_check check (tip_cents >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'payments_tip_cents_check') then
    alter table public.payments add constraint payments_tip_cents_check check (tip_cents >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'contractor_earnings_tip_cents_check') then
    alter table public.contractor_earnings add constraint contractor_earnings_tip_cents_check check (tip_cents >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'contractor_earnings_stripe_reversed_cents_check') then
    alter table public.contractor_earnings add constraint contractor_earnings_stripe_reversed_cents_check check (stripe_reversed_cents >= 0);
  end if;
end $$;

comment on column public.orders.tip_cents is 'Optional customer tip; 100% is added to the assigned washer earnings.';
comment on column public.contractor_earnings.tip_cents is 'Customer tip included in washer earnings; WashMate retains none.';
comment on column public.payments.stripe_processing_fee_actual_cents is 'Actual Stripe processing fee from the charge balance transaction; paid by WashMate.';
comment on column public.contractor_earnings.stripe_transfer_id is 'Stripe Connect transfer ID for the washer payout.';

-- New orders start with the selected 80/20 model and Stripe as the payment provider.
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
  v_washmate_share integer;
  v_washer_share integer;
  v_estimated_stripe_fee integer;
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
  v_load_category := case when p_includes_comforter then 'comforter' when p_includes_bedding then 'bulky_bedding' else 'standard' end;
  v_washmate_share := round(v_laundry_cents * 0.20)::integer;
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
      'fulfillment_mode','admin_assigned',
      'assignment_status','awaiting_admin_assignment',
      'pricing_version','washmate_80_20_split_v1',
      'tax_status','tax_configuration_pending_review'
    ),
    2000,v_washmate_share,v_washer_share,0
  )
  returning id,orders.order_number into v_order_id,v_order_number;

  insert into public.payments(
    order_id,customer_id,provider_id,amount_cents,currency,status,
    platform_fee_cents,payment_provider,square_application_fee_cents,
    stripe_processing_fee_estimated_cents,tip_cents
  )
  values(v_order_id,v_customer_id,null,v_total_cents,'usd','pending',0,'stripe',0,v_estimated_stripe_fee,0)
  returning id into v_payment_id;

  return query select v_order_id,v_payment_id,v_order_number,v_total_cents,v_weight;
end;
$function$;

revoke all on function public.wm_create_checkout_order(uuid,text,integer,text,jsonb,jsonb,double precision,double precision,text,text,boolean,boolean) from public, anon, authenticated;
grant execute on function public.wm_create_checkout_order(uuid,text,integer,text,jsonb,jsonb,double precision,double precision,text,text,boolean,boolean) to service_role;

-- Keep the existing trigger name to avoid changing trigger bindings, but apply
-- the 80/20 accounting to Stripe orders as well as legacy Square records.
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

    v_contractor_target := round(v_order.subtotal_cents * 0.80)::integer
      + greatest(coalesce(v_order.distance_fee_cents, 0), 0);
    v_washmate_gross_share := round(v_order.subtotal_cents * 0.20)::integer;
    v_estimated_fee := round(v_order.total_cents * 0.029)::integer + 30;

    if v_contractor_target < 0 or v_washmate_gross_share < v_estimated_fee then
      raise exception 'Order total is too low to cover the estimated Stripe processing cost; checkout blocked';
    end if;

    update public.orders
    set commission_rate_bps = 2000,
        commission_cents = v_washmate_gross_share,
        washer_share_cents = v_contractor_target,
        updated_at = now()
    where id = new.order_id;

    new.platform_fee_cents := 0;
    new.square_application_fee_cents := 0;
    new.washer_target_cents := v_contractor_target;
    new.stripe_processing_fee_estimated_cents := v_estimated_fee;
    if new.payment_provider = 'square' then
      new.square_processing_fee_estimated_cents := v_estimated_fee;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.wm_square_accounting_before_payment_assignment() from public, anon, authenticated;
grant execute on function public.wm_square_accounting_before_payment_assignment() to service_role;

-- The earning ledger now validates Stripe payments and includes the full optional tip.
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
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Trusted server role required'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.provider_id is null or not exists (
    select 1 from public.profiles where id = v_order.provider_id and role = 'provider'
  ) then raise exception 'Paid WashMate order with an assigned contractor was not found'; end if;
  if v_order.status in ('cancelled','refunded') then raise exception 'A cancelled or refunded order cannot create a contractor earning'; end if;

  select * into v_payment from public.payments
  where order_id = p_order_id and payment_provider in ('stripe','square')
  order by created_at desc limit 1 for update;
  if not found or v_payment.status <> 'succeeded'
     or v_payment.customer_id is distinct from v_order.customer_id
     or v_payment.provider_id is distinct from v_order.provider_id
     or lower(coalesce(v_payment.currency, '')) <> 'usd'
     or v_payment.amount_cents <> v_order.total_cents
     or (v_payment.payment_provider = 'stripe' and (v_payment.stripe_payment_intent_id is null or v_payment.stripe_charge_id is null))
     or (v_payment.payment_provider = 'square' and v_payment.square_payment_id is null) then
    raise exception 'A verified successful payment matching the order, customer, washer, currency, and amount is required';
  end if;

  v_amount := greatest(coalesce(v_order.washer_share_cents, 0), 0)
    + greatest(coalesce(v_order.tip_cents, 0), 0);
  if v_amount < 0 or v_amount > v_payment.amount_cents then
    raise exception 'Calculated contractor earnings are invalid for this paid order';
  end if;

  v_pricing_version := coalesce(nullif(v_order.booking_details ->> 'pricing_version', ''), 'washmate_80_20_split_v1');
  if exists (select 1 from public.refund_requests where order_id = v_order.id
    and status in ('pending_review','approved','processing','succeeded')) then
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
      jsonb_build_object(
        'payment_id',v_payment.id,
        'payment_provider',v_payment.payment_provider,
        'stripe_payment_intent_id',v_payment.stripe_payment_intent_id,
        'stripe_charge_id',v_payment.stripe_charge_id,
        'square_payment_id',v_payment.square_payment_id,
        'tip_cents',greatest(coalesce(v_order.tip_cents,0),0)
      )
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing;
  end if;
  return v_earning_id;
end;
$function$;

revoke all on function public.wm_create_contractor_earning_for_paid_order(uuid) from public, anon, authenticated;
grant execute on function public.wm_create_contractor_earning_for_paid_order(uuid) to service_role;
