-- Retire Square from the active WashMate application.
-- Historical payment evidence is archived before Square-only tables/columns are removed.
-- Existing migration files are intentionally immutable; this is the forward cleanup migration.

create table if not exists public.legacy_payment_records (
  id bigint generated always as identity primary key,
  source_table text not null,
  source_record_id text not null,
  processor text not null default 'legacy',
  payload jsonb not null,
  archived_at timestamptz not null default now(),
  unique (source_table, source_record_id)
);
alter table public.legacy_payment_records enable row level security;
revoke all on public.legacy_payment_records from public, anon, authenticated;
grant all on public.legacy_payment_records to service_role;

-- Preserve complete historical payment rows before normalizing the live provider field.
insert into public.legacy_payment_records(source_table, source_record_id, payload)
select 'payments', p.id::text, to_jsonb(p)
from public.payments p
where p.payment_provider = 'square'
   or coalesce(to_jsonb(p)->>'square_payment_id','') <> ''
   or coalesce(to_jsonb(p)->>'square_order_id','') <> ''
on conflict (source_table, source_record_id) do nothing;

insert into public.legacy_payment_records(source_table, source_record_id, payload)
select 'washmate_receipts',
       coalesce(to_jsonb(r)->>'id', to_jsonb(r)->>'receipt_number', md5(to_jsonb(r)::text)),
       to_jsonb(r)
from public.washmate_receipts r
where coalesce(to_jsonb(r)->>'square_event_id','') <> ''
   or coalesce(to_jsonb(r)->>'square_payment_id','') <> ''
   or coalesce(to_jsonb(r)->>'square_order_id','') <> ''
on conflict (source_table, source_record_id) do nothing;

insert into public.legacy_payment_records(source_table, source_record_id, payload)
select 'refund_requests', r.id::text, to_jsonb(r)
from public.refund_requests r
where coalesce(to_jsonb(r)->>'square_refund_id','') <> ''
on conflict (source_table, source_record_id) do nothing;

insert into public.legacy_payment_records(source_table, source_record_id, payload)
select 'payment_webhook_events',
       coalesce(to_jsonb(e)->>'id', to_jsonb(e)->>'square_event_id', md5(to_jsonb(e)::text)),
       to_jsonb(e)
from public.payment_webhook_events e
where coalesce(to_jsonb(e)->>'provider','') = 'square'
   or coalesce(to_jsonb(e)->>'square_event_id','') <> ''
on conflict (source_table, source_record_id) do nothing;

-- Archive Square-only operational tables when they still exist. Some staging databases
-- already ran an earlier retirement migration, so these tables may be absent.
-- Encrypted OAuth credentials are deliberately excluded from the archive.
do $archive_square$
begin
  if to_regclass('public.square_seller_connections') is not null then
    execute $q$
      insert into public.legacy_payment_records(source_table, source_record_id, payload)
      select 'square_seller_connections',
             coalesce(to_jsonb(s)->>'provider_id', md5(to_jsonb(s)::text)),
             to_jsonb(s) - 'access_token_ciphertext' - 'refresh_token_ciphertext'
      from public.square_seller_connections s
      on conflict (source_table, source_record_id) do nothing
    $q$;
  end if;
  if to_regclass('public.square_oauth_states') is not null then
    execute $q$
      insert into public.legacy_payment_records(source_table, source_record_id, payload)
      select 'square_oauth_states', coalesce(to_jsonb(s)->>'state_hash', md5(to_jsonb(s)::text)), to_jsonb(s)
      from public.square_oauth_states s
      on conflict (source_table, source_record_id) do nothing
    $q$;
  end if;
  if to_regclass('public.square_commission_settings') is not null then
    execute $q$
      insert into public.legacy_payment_records(source_table, source_record_id, payload)
      select 'square_commission_settings', coalesce(to_jsonb(s)->>'singleton', md5(to_jsonb(s)::text)), to_jsonb(s)
      from public.square_commission_settings s
      on conflict (source_table, source_record_id) do nothing
    $q$;
  end if;
  if to_regclass('public.square_commission_audit') is not null then
    execute $q$
      insert into public.legacy_payment_records(source_table, source_record_id, payload)
      select 'square_commission_audit', coalesce(to_jsonb(s)->>'id', md5(to_jsonb(s)::text)), to_jsonb(s)
      from public.square_commission_audit s
      on conflict (source_table, source_record_id) do nothing
    $q$;
  end if;
  if to_regclass('public.square_payment_events') is not null then
    execute $q$
      insert into public.legacy_payment_records(source_table, source_record_id, payload)
      select 'square_payment_events', coalesce(to_jsonb(s)->>'event_id', md5(to_jsonb(s)::text)), to_jsonb(s)
      from public.square_payment_events s
      on conflict (source_table, source_record_id) do nothing
    $q$;
  end if;
  if to_regclass('public.square_refunds') is not null then
    execute $q$
      insert into public.legacy_payment_records(source_table, source_record_id, payload)
      select 'square_refunds', coalesce(to_jsonb(s)->>'square_refund_id', md5(to_jsonb(s)::text)), to_jsonb(s)
      from public.square_refunds s
      on conflict (source_table, source_record_id) do nothing
    $q$;
  end if;
  if to_regclass('public.square_disputes') is not null then
    execute $q$
      insert into public.legacy_payment_records(source_table, source_record_id, payload)
      select 'square_disputes', coalesce(to_jsonb(s)->>'dispute_id', md5(to_jsonb(s)::text)), to_jsonb(s)
      from public.square_disputes s
      on conflict (source_table, source_record_id) do nothing
    $q$;
  end if;
  if to_regclass('public.square_checkout_sessions') is not null then
    execute $q$
      insert into public.legacy_payment_records(source_table, source_record_id, payload)
      select 'square_checkout_sessions', coalesce(to_jsonb(s)->>'token_hash', md5(to_jsonb(s)::text)), to_jsonb(s)
      from public.square_checkout_sessions s
      on conflict (source_table, source_record_id) do nothing
    $q$;
  end if;
end;
$archive_square$;

insert into public.legacy_payment_records(source_table, source_record_id, payload)
select 'contractor_earning_events', e.id::text, to_jsonb(e)
from public.contractor_earning_events e
where coalesce(e.metadata, '{}'::jsonb) ? 'square_payment_id'
on conflict (source_table, source_record_id) do nothing;

-- Existing Square rows that are only unpaid reservations (no processor-side IDs)
-- are not Square charges. Re-home those reservations as Stripe-pending records so
-- assigned orders can resume the Stripe checkout flow. No Stripe session is created
-- and no customer is charged by this migration. Expired pickup holds still require
-- normal rescheduling before checkout can proceed.
update public.payments p
set payment_provider = 'stripe',
    updated_at = now()
from public.orders o
where p.order_id = o.id
  and p.payment_provider = 'square'
  and p.status = 'pending'
  and o.status = 'pending_payment'
  and to_jsonb(p)->>'square_payment_id' is null
  and to_jsonb(p)->>'square_order_id' is null
  and to_jsonb(p)->>'square_payment_link_id' is null
  and p.stripe_payment_intent_id is null
  and p.stripe_checkout_session_id is null
  and p.amount_cents = o.total_cents + greatest(coalesce(p.tip_cents, 0), 0);

-- Historical Square charges and any incomplete/unverifiable rows remain legacy;
-- they are never recharged through Stripe.
alter table public.payments drop constraint if exists payments_payment_provider_check;
update public.payments set payment_provider = 'legacy' where payment_provider = 'square';
alter table public.payments
  add constraint payments_payment_provider_check check (payment_provider in ('stripe','legacy'));

alter table public.payment_webhook_events drop constraint if exists payment_webhook_events_provider_check;
delete from public.payment_webhook_events e
where e.provider = 'square'
   or nullif(to_jsonb(e)->>'square_event_id', '') is not null;
alter table public.payment_webhook_events
  add constraint payment_webhook_events_provider_check check (provider in ('stripe','legacy'));

-- Remove Square identifiers from active operational/audit payloads after archival.
update public.washmate_receipts
set receipt_snapshot = coalesce(receipt_snapshot, '{}'::jsonb)
  - 'squarePaymentId' - 'squareOrderId' - 'squareEventId'
where coalesce(receipt_snapshot, '{}'::jsonb) ?| array['squarePaymentId','squareOrderId','squareEventId'];

update public.contractor_earning_events
set metadata = coalesce(metadata, '{}'::jsonb) - 'square_payment_id'
where coalesce(metadata, '{}'::jsonb) ? 'square_payment_id';

-- Remove Square-specific database functions and triggers.
drop trigger if exists wm_square_accounting_after_order_assignment on public.orders;
drop trigger if exists wm_square_accounting_before_payment_assignment on public.payments;
drop function if exists public.wm_reserve_square_washer(uuid);
drop function if exists public.wm_admin_update_square_commission(integer, uuid);
drop function if exists public.wm_apply_square_accounting_for_order(uuid);
drop function if exists public.wm_square_accounting_after_order_assignment();
drop function if exists public.wm_square_accounting_before_payment_assignment();
drop function if exists public.wm_claim_square_webhook_event(text, text, text, text);
drop function if exists public.wm_claim_square_payment_webhook(text, text);

-- Keep the first-claim-wins washer dispatch, but accept Stripe reservations only.
create or replace function private.wm_claim_broadcast_order_impl(p_order_id uuid)
returns table(order_id uuid, order_number bigint, washer_id uuid, customer_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_washer_id uuid := auth.uid();
  v_order public.orders%rowtype;
  v_payment_updated integer;
begin
  if v_washer_id is null or not private.wm_is_fully_approved_washer(v_washer_id) then
    raise exception 'Only fully approved WashMate washers can claim orders';
  end if;
  if not exists (
    select 1 from public.washer_order_broadcasts b
    where b.order_id = p_order_id and b.washer_id = v_washer_id
  ) then
    raise exception 'This order was not broadcast to your washer account';
  end if;

  update public.orders o
    set provider_id = v_washer_id,
        provider_assigned_at = now(),
        updated_at = now(),
        booking_details = coalesce(o.booking_details, '{}'::jsonb)
          || jsonb_build_object('fulfillment_mode','washer_claim_broadcast',
                                'assignment_status','washer_claimed',
                                'claimed_at',now())
  where o.id = p_order_id
    and o.status = 'pending_payment'
    and o.provider_id is null
    and coalesce(o.booking_details->>'fulfillment_mode','admin_assigned')
      in ('admin_assigned','washer_claim_broadcast')
  returning o.* into v_order;
  if not found then
    raise exception 'This order has already been claimed or is no longer available';
  end if;

  update public.payments p
    set provider_id = v_washer_id, updated_at = now()
  where p.order_id = p_order_id
    and p.status = 'pending'
    and p.payment_provider = 'stripe'
    and p.provider_id is null;
  get diagnostics v_payment_updated = row_count;
  if v_payment_updated <> 1 then
    raise exception 'The WashMate Stripe payment reservation is not ready; the order claim was rolled back';
  end if;

  update public.pickup_window_holds h
    set expires_at = now() + interval '30 minutes', updated_at = now()
  where h.order_id = p_order_id and h.status = 'held'
    and h.expires_at > now();
  if not found then
    raise exception 'The pickup reservation expired; the order claim was rolled back';
  end if;

  insert into public.order_events(order_id, actor_id, event_type, from_status, to_status, message, metadata)
  values (
    p_order_id, v_washer_id, 'washer_claimed_broadcast_order',
    'pending_payment', 'pending_payment',
    'Washer claimed an order from the all-approved-washers broadcast.',
    jsonb_build_object('dispatch_mode','broadcast_first_claim_wins')
  );

  update public.washer_order_broadcasts
    set claimed_at = now(), updated_at = now()
  where order_id = p_order_id;

  return query select v_order.id, v_order.order_number, v_washer_id, v_order.customer_id;
end;
$$;
revoke all on function private.wm_claim_broadcast_order_impl(uuid) from public, anon;
grant execute on function private.wm_claim_broadcast_order_impl(uuid) to authenticated;

-- Create contractor earnings only from a verified Stripe charge, using the
-- selected 80% washer share + distance compensation + 100% of the optional tip.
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
  ) then raise exception 'Paid WashMate order with an assigned washer was not found'; end if;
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
        'tip_cents',greatest(coalesce(v_order.tip_cents,0),0))
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing;
  end if;
  return v_earning_id;
end;
$function$;
revoke all on function public.wm_create_contractor_earning_for_paid_order(uuid) from public, anon, authenticated;
grant execute on function public.wm_create_contractor_earning_for_paid_order(uuid) to service_role;

-- Approval is restricted to delivered, fully paid Stripe orders with no active refund.
create or replace function public.wm_approve_contractor_earning(p_earning_id uuid, p_admin_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_earning public.contractor_earnings%rowtype;
  v_order_status text;
  v_payment_status text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Trusted server role required'; end if;
  if p_admin_id is null or not exists (select 1 from public.profiles where id = p_admin_id and role = 'admin') then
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
    raise exception 'A customer refund is pending or has completed; staff must reconcile it before approving washer earnings';
  end if;

  update public.contractor_earnings
  set status = 'approved', approved_at = now(), held_reason = null, updated_at = now()
  where id = p_earning_id and status = 'pending';
  return true;
end;
$$;
revoke all on function public.wm_approve_contractor_earning(uuid, uuid) from public, anon, authenticated;
grant execute on function public.wm_approve_contractor_earning(uuid, uuid) to service_role;

-- Only verified Stripe charges can reserve a new online refund request.
create or replace function public.wm_reserve_refund_request(
  p_ticket_id uuid,
  p_payment_id uuid,
  p_order_id uuid,
  p_customer_id uuid,
  p_requested_amount_cents integer,
  p_reason text
)
returns uuid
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
  if not found or v_payment.status not in ('succeeded','partially_refunded')
     or v_payment.payment_provider <> 'stripe'
     or v_payment.stripe_payment_intent_id is null then
    raise exception 'Only a verified Stripe payment is eligible for an online refund request';
  end if;

  select coalesce(sum(requested_amount_cents), 0) into v_reserved
  from public.refund_requests
  where payment_id = p_payment_id
    and status in ('pending_review','approved','processing','succeeded')
    and stripe_refund_id is null;

  if p_requested_amount_cents > v_payment.amount_cents - v_reserved then
    raise exception 'Requested refund exceeds the remaining refundable amount';
  end if;

  insert into public.refund_requests(ticket_id,payment_id,order_id,customer_id,requested_amount_cents,reason,status)
  values (p_ticket_id,p_payment_id,p_order_id,p_customer_id,p_requested_amount_cents,p_reason,'pending_review')
  returning id into v_refund_id;
  return v_refund_id;
end;
$$;
revoke all on function public.wm_reserve_refund_request(uuid, uuid, uuid, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.wm_reserve_refund_request(uuid, uuid, uuid, uuid, integer, text) to service_role;

-- Recreate order creation without any Square columns or provider defaults.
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
    platform_fee_cents,payment_provider,stripe_processing_fee_estimated_cents,tip_cents,washer_target_cents
  )
  values(v_order_id,v_customer_id,null,v_total_cents,'usd','pending',0,'stripe',v_estimated_stripe_fee,0,v_washer_share)
  returning id into v_payment_id;

  return query select v_order_id,v_payment_id,v_order_number,v_total_cents,v_weight;
end;
$function$;
revoke all on function public.wm_create_checkout_order(uuid,text,integer,text,jsonb,jsonb,double precision,double precision,text,text,boolean,boolean) from public, anon, authenticated;
grant execute on function public.wm_create_checkout_order(uuid,text,integer,text,jsonb,jsonb,double precision,double precision,text,text,boolean,boolean) to service_role;

-- Preserve manual payout handling for historical non-Stripe payments after Square is retired.
-- New Stripe earnings must continue through the Stripe Connect transfer release route.
create or replace function public.wm_create_contractor_payout_batch(
  p_earning_ids uuid[],
  p_payout_provider text,
  p_admin_id uuid
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_batch_id uuid;
  v_selected_count integer;
  v_distinct_count integer;
  v_total bigint;
  v_updated integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Trusted server role required';
  end if;
  if p_admin_id is null or not exists (
    select 1 from public.profiles where id = p_admin_id and role = 'admin'
  ) then
    raise exception 'Administrator approval is required';
  end if;
  if p_earning_ids is null or cardinality(p_earning_ids) < 1 or cardinality(p_earning_ids) > 100 then
    raise exception 'Select between 1 and 100 contractor earnings';
  end if;
  if coalesce(trim(p_payout_provider), '') not in ('manual_ach','check','other') then
    raise exception 'Choose a supported external payout method';
  end if;

  perform set_config('request.jwt.claim.sub', p_admin_id::text, true);

  perform e.id
  from public.contractor_earnings e
  left join public.contractor_payout_batches prior_batch on prior_batch.id = e.payout_batch_id
  where e.id = any(p_earning_ids)
    and e.status in ('approved','failed')
    and (e.payout_batch_id is null or prior_batch.status in ('failed','partially_failed','cancelled'))
  for update of e;

  select count(*), count(distinct e.id), coalesce(sum(e.amount_cents), 0)
  into v_selected_count, v_distinct_count, v_total
  from public.contractor_earnings e
  left join public.contractor_payout_batches prior_batch on prior_batch.id = e.payout_batch_id
  where e.id = any(p_earning_ids)
    and e.status in ('approved','failed')
    and (e.payout_batch_id is null or prior_batch.status in ('failed','partially_failed','cancelled'));

  if v_selected_count <> cardinality(p_earning_ids) or v_distinct_count <> cardinality(p_earning_ids) then
    raise exception 'One or more selected earnings are no longer eligible for a payout batch';
  end if;

  if exists (
    select 1
    from public.contractor_earnings e
    where e.id = any(p_earning_ids)
      and not exists (
        select 1 from public.payments p
        where p.order_id = e.order_id and p.payment_provider = 'legacy'
      )
  ) then
    raise exception 'Stripe earnings must be released through Stripe Connect; manual payout batches are reserved for historical legacy payments';
  end if;

  insert into public.contractor_payout_batches(
    status, payout_provider, total_amount_cents, currency, created_by
  ) values (
    'draft', p_payout_provider, v_total, 'USD', p_admin_id
  ) returning id into v_batch_id;

  update public.contractor_earnings e
  set payout_batch_id = v_batch_id,
      payout_provider = p_payout_provider,
      updated_at = now()
  where e.id = any(p_earning_ids)
    and e.status in ('approved','failed')
    and (
      e.payout_batch_id is null
      or exists (
        select 1 from public.contractor_payout_batches prior_batch
        where prior_batch.id = e.payout_batch_id
          and prior_batch.status in ('failed','partially_failed','cancelled')
      )
    );
  get diagnostics v_updated = row_count;
  if v_updated <> cardinality(p_earning_ids) then
    raise exception 'Payout batch could not reserve every selected earning';
  end if;

  return v_batch_id;
end;
$function$;
revoke all on function public.wm_create_contractor_payout_batch(uuid[], text, uuid) from public, anon, authenticated;
grant execute on function public.wm_create_contractor_payout_batch(uuid[], text, uuid) to service_role;

-- Drop Square-only operational tables after their data is preserved above.
drop table if exists public.square_refunds;
drop table if exists public.square_disputes;
drop table if exists public.square_checkout_sessions;
drop table if exists public.square_payment_events;
drop table if exists public.square_commission_audit;
drop table if exists public.square_commission_settings;
drop table if exists public.square_oauth_states;
drop table if exists public.square_seller_connections;

-- Remove Square-specific payment/receipt/refund/webhook columns.
alter table public.payments
  drop column if exists square_payment_link_id,
  drop column if exists square_order_id,
  drop column if exists square_payment_id,
  drop column if exists square_merchant_id,
  drop column if exists square_location_id,
  drop column if exists square_application_fee_cents,
  drop column if exists square_processing_fee_cents,
  drop column if exists square_seller_proceeds_cents,
  drop column if exists square_refund_id,
  drop column if exists square_processing_fee_estimated_cents,
  drop column if exists square_seller_proceeds_variance_cents;

alter table public.washmate_receipts
  drop column if exists square_event_id,
  drop column if exists square_payment_id,
  drop column if exists square_order_id;

alter table public.refund_requests
  drop column if exists square_refund_id;

alter table public.payment_webhook_events
  drop column if exists square_event_id;

-- Keep only generic historical payment data in active tables; all original provider
-- identifiers and snapshots remain in legacy_payment_records for audit/reconciliation.
