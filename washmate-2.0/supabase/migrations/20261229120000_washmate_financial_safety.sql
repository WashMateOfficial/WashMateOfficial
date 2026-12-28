-- Financial safety boundary for WashMate staging/test records.
-- Test-mode orders remain usable for sandbox checkout verification, but never
-- enter revenue or contractor earnings/payouts.

create or replace function private.wm_mark_test_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.is_test then
    new.is_test := true;
  end if;
  if current_setting('washmate.is_test_order', true) = 'true' then
    new.is_test := true;
  end if;
  return new;
end;
$$;

drop trigger if exists wm_mark_test_order_before_write on public.orders;
create trigger wm_mark_test_order_before_write
before insert or update of is_test on public.orders
for each row execute function private.wm_mark_test_order();

create or replace function private.wm_sync_payment_test_flag()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order_is_test boolean;
begin
  select o.is_test into v_order_is_test
  from public.orders o where o.id = new.order_id;
  if not found then raise exception 'Payment must reference an existing WashMate order'; end if;
  new.is_test := coalesce(new.is_test, false) or coalesce(v_order_is_test, false);
  return new;
end;
$$;

drop trigger if exists wm_sync_payment_test_flag_before_write on public.payments;
create trigger wm_sync_payment_test_flag_before_write
before insert or update of order_id, is_test on public.payments
for each row execute function private.wm_sync_payment_test_flag();

create or replace function private.wm_block_test_order_earning()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.orders o where o.id = new.order_id and o.is_test)
     or exists (select 1 from public.payments p where p.order_id = new.order_id and p.is_test) then
    raise exception 'Test orders and test payments cannot create contractor earnings';
  end if;
  return new;
end;
$$;

drop trigger if exists wm_block_test_order_earning_before_write on public.contractor_earnings;
create trigger wm_block_test_order_earning_before_write
before insert or update on public.contractor_earnings
for each row execute function private.wm_block_test_order_earning();

create or replace function private.wm_broadcast_new_order_to_washers()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.is_test or new.status <> 'pending_payment' or new.provider_id is not null then
    return new;
  end if;

  insert into public.washer_order_broadcasts (
    order_id, washer_id, washer_email, pickup_zip, service_type,
    estimated_weight_lbs, estimated_bag_count,
    requested_pickup_window_start, requested_pickup_window_end
  )
  select
    new.id, wa.user_id, wa.email,
    nullif(new.pickup_address->>'zip',''),
    new.service_type, new.estimated_weight_lbs, new.estimated_bag_count,
    new.requested_pickup_window_start, new.requested_pickup_window_end
  from public.washer_applications wa
  where private.wm_is_fully_approved_washer(wa.user_id)
    and nullif(trim(wa.email),'') is not null
  on conflict (order_id, washer_id) do nothing;

  return new;
end;
$$;

-- A separate service-role-only RPC is used by the sandbox booking route.
-- The transaction-local marker is read by the BEFORE INSERT order trigger,
-- so no washer broadcast is emitted for a sandbox test order.
create or replace function public.wm_create_test_checkout_order_with_pickup(
  p_customer_id uuid,
  p_service_type text,
  p_bag_count integer,
  p_bag_fill text,
  p_contact jsonb,
  p_pickup_address jsonb,
  p_estimated_latitude double precision,
  p_estimated_longitude double precision,
  p_pickup_notes text,
  p_laundry_notes text,
  p_includes_bedding boolean,
  p_includes_comforter boolean,
  p_pickup_date date,
  p_window_start time without time zone
)
returns table(order_id uuid, payment_id uuid, order_number bigint, amount_cents integer, estimated_weight_lbs numeric)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Trusted server role required';
  end if;
  perform set_config('washmate.is_test_order', 'true', true);
  return query
    select * from public.wm_create_checkout_order_with_pickup(
      p_customer_id,p_service_type,p_bag_count,p_bag_fill,p_contact,p_pickup_address,
      p_estimated_latitude,p_estimated_longitude,p_pickup_notes,p_laundry_notes,
      p_includes_bedding,p_includes_comforter,p_pickup_date,p_window_start
    );
end;
$$;

revoke all on function public.wm_create_test_checkout_order_with_pickup(
  uuid,text,integer,text,jsonb,jsonb,double precision,double precision,text,text,boolean,boolean,date,time
) from public, anon, authenticated;
grant execute on function public.wm_create_test_checkout_order_with_pickup(
  uuid,text,integer,text,jsonb,jsonb,double precision,double precision,text,text,boolean,boolean,date,time
) to service_role;

-- Production-facing reporting sources explicitly exclude either side of a
-- test-flag mismatch. Admin/reporting code should read these views, not raw rows.
create or replace view public.wm_production_payments as
select p.*
from public.payments p
join public.orders o on o.id = p.order_id
where p.is_test = false and o.is_test = false;

create or replace view public.wm_production_orders as
select o.*
from public.orders o
where o.is_test = false
  and not exists (select 1 from public.payments p where p.order_id = o.id and p.is_test);

create or replace view public.wm_production_contractor_earnings as
select e.*
from public.contractor_earnings e
join public.orders o on o.id = e.order_id
where o.is_test = false
  and not exists (select 1 from public.payments p where p.order_id = o.id and p.is_test);

revoke all on public.wm_production_payments, public.wm_production_orders, public.wm_production_contractor_earnings from anon, authenticated;
grant select on public.wm_production_payments, public.wm_production_orders, public.wm_production_contractor_earnings to service_role;

-- Reconcile classification in case a test payment was inserted before this guard.
update public.payments p set is_test = true
from public.orders o
where o.id = p.order_id and o.is_test = true and p.is_test = false;

-- Test assertion: a test order with an assigned washer must reject ledger insertion.
do $$
declare
  v_order public.orders%rowtype;
begin
  select * into v_order from public.orders
  where is_test = true and provider_id is not null
  order by created_at desc limit 1;
  if found then
    begin
      insert into public.contractor_earnings(
        order_id, contractor_id, currency, amount_cents, status, pricing_version, tip_cents
      ) values (
        v_order.id, v_order.provider_id, 'USD', 1, 'pending', 'financial_safety_test', 0
      );
      raise exception 'Financial safety assertion failed: test earning insert unexpectedly succeeded';
    exception when others then
      if sqlerrm not like 'Test orders and test payments cannot create contractor earnings' then
        raise;
      end if;
    end;
  end if;
end;
$$;
