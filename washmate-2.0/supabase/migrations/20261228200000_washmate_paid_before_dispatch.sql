-- Customer payment must be verified before washer dispatch can see or claim an order.
-- This migration keeps unpaid broadcasts dormant, permits test-only staging access,
-- and assigns a paid order without collecting payment a second time.

create table if not exists private.wm_staging_washer_test_access (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  expires_at timestamptz not null,
  reason text not null,
  created_at timestamptz not null default now()
);

create or replace function public.wm_is_staging_test_washer_access(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.wm_staging_washer_test_access a
    where a.user_id = p_user_id
      and a.expires_at > now()
  );
$$;
revoke all on function public.wm_is_staging_test_washer_access(uuid) from public, anon, authenticated;
grant execute on function public.wm_is_staging_test_washer_access(uuid) to service_role;

-- Washer eligibility is based on WashMate approval requirements, not the retired Square connection.
create or replace function private.wm_is_fully_approved_washer(p_washer_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join public.provider_applications pa on pa.user_id = p.id and pa.status = 'approved'
    join public.washer_applications wa on wa.user_id = p.id and wa.application_status = 'approved'
    where p.id = p_washer_id
      and p.role = 'provider'
      and exists (
        select 1 from public.provider_services ps
        where ps.provider_id = p.id and ps.active = true
      )
      and (
        (wa.screening_status = 'clear' and wa.authorized_at is not null
          and wa.authorization_revoked_at is null)
        or
        (wa.provisional_clearance_until > now()
          and wa.provisional_clearance_approved_by is not null
          and wa.provisional_identity_reviewed_at is not null
          and wa.provisional_identity_reviewed_by is not null)
      )
      and wa.training_completed_at is not null
      and wa.quiz_passed_at is not null
      and coalesce(wa.quiz_score, 0) >= 80
      and wa.driver_license_object_path is not null
      and (
        (wa.uses_partner_laundromat = false and wa.machine_photo_object_path is not null)
        or
        (wa.uses_partner_laundromat = true and wa.partner_laundromat_id is not null
          and exists (
            select 1 from public.washer_laundromat_access wla
            where wla.provider_id = p.id
              and wla.partner_id = wa.partner_laundromat_id
              and wla.status = 'approved'
          ))
      )
  );
$$;
revoke all on function private.wm_is_fully_approved_washer(uuid) from public, anon, authenticated;

-- A paid, unassigned order remains available. Close broadcasts only on assignment or terminal status.
create or replace function private.wm_close_order_broadcasts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.provider_id is not null
     or new.status in ('cancelled','refunded','completed','delivered') then
    update public.washer_order_broadcasts
      set claimed_at = coalesce(claimed_at, now()), updated_at = now()
    where order_id = new.id;
  end if;
  return new;
end;
$$;
revoke all on function private.wm_close_order_broadcasts() from public, anon, authenticated;


-- Test orders are visible only to explicitly enabled staging test washers.
-- Production orders continue to go only to fully approved washers.
create or replace function private.wm_broadcast_new_order_to_washers()
returns trigger
language plpgsql
security definer
set search_path = ''
as $wm_broadcast$
begin
  if new.status <> 'pending_payment' or new.provider_id is not null then
    return new;
  end if;

  insert into public.washer_order_broadcasts (
    order_id, washer_id, washer_email, pickup_zip, service_type,
    estimated_weight_lbs, estimated_bag_count,
    requested_pickup_window_start, requested_pickup_window_end
  )
  select
    new.id, eligible.user_id, eligible.email,
    nullif(new.pickup_address->>'zip',''),
    new.service_type, new.estimated_weight_lbs, new.estimated_bag_count,
    new.requested_pickup_window_start, new.requested_pickup_window_end
  from (
    select wa.user_id, wa.email
    from public.washer_applications wa
    where not coalesce(new.is_test, false)
      and private.wm_is_fully_approved_washer(wa.user_id)

    union

    select a.user_id, u.email
    from private.wm_staging_washer_test_access a
    join public.profiles p on p.id = a.user_id and p.role = 'provider'
    join auth.users u on u.id = a.user_id
    where coalesce(new.is_test, false)
      and a.expires_at > now()
  ) eligible
  where nullif(trim(eligible.email), '') is not null
  on conflict (order_id, washer_id) do nothing;

  return new;
end;
$wm_broadcast$;
revoke all on function private.wm_broadcast_new_order_to_washers() from public, anon, authenticated;

create or replace function private.wm_claim_broadcast_order_impl(p_order_id uuid)
returns table(order_id uuid, order_number bigint, washer_id uuid, customer_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_washer_id uuid := auth.uid();
  v_order public.orders%rowtype;
  v_payment public.payments%rowtype;
begin
  if v_washer_id is null then
    raise exception 'Sign in with your WashMate washer account to claim an order';
  end if;

  select * into v_order
  from public.orders o
  where o.id = p_order_id
  for update;

  if not found or v_order.status <> 'pickup_scheduled' or v_order.provider_id is not null then
    raise exception 'This paid order has already been claimed or is no longer available';
  end if;

  if not private.wm_is_fully_approved_washer(v_washer_id)
     and not (
       coalesce(v_order.is_test, false)
       and exists (
         select 1 from private.wm_staging_washer_test_access a
         where a.user_id = v_washer_id and a.expires_at > now()
       )
     ) then
    raise exception 'Only fully approved WashMate washers can claim customer orders';
  end if;

  if not exists (
    select 1 from public.washer_order_broadcasts b
    where b.order_id = p_order_id
      and b.washer_id = v_washer_id
      and b.claimed_at is null
  ) then
    raise exception 'This paid order was not offered to your washer account';
  end if;

  select * into v_payment
  from public.payments p
  where p.order_id = p_order_id
    and p.customer_id = v_order.customer_id
    and p.provider_id is null
    and p.payment_provider = 'stripe'
    and p.status = 'succeeded'
    and p.amount_cents = v_order.total_cents
    and p.is_test = v_order.is_test
  order by p.created_at desc
  limit 1
  for update;

  if not found
     or v_payment.stripe_payment_intent_id is null
     or v_payment.stripe_charge_id is null then
    raise exception 'A verified successful Stripe payment is required before this order can be claimed';
  end if;

  if not exists (
    select 1 from public.pickup_window_holds h
    where h.order_id = p_order_id
      and h.customer_id = v_order.customer_id
      and h.status = 'confirmed'
  ) then
    raise exception 'The customer pickup reservation is not confirmed; this order cannot be claimed';
  end if;

  update public.orders o
    set provider_id = v_washer_id,
        provider_assigned_at = now(),
        updated_at = now(),
        booking_details = coalesce(o.booking_details, '{}'::jsonb)
          || jsonb_build_object(
            'fulfillment_mode','washer_claim_broadcast',
            'assignment_status','washer_claimed',
            'claimed_at',now()
          )
  where o.id = p_order_id
    and o.status = 'pickup_scheduled'
    and o.provider_id is null;

  if not found then
    raise exception 'Another washer claimed this order first';
  end if;

  update public.payments p
    set provider_id = v_washer_id,
        washer_target_cents = greatest(coalesce(v_order.washer_share_cents, 0), 0),
        updated_at = now()
  where p.id = v_payment.id
    and p.status = 'succeeded'
    and p.provider_id is null;

  if not found then
    raise exception 'The paid order assignment could not be saved; the claim was rolled back';
  end if;

  insert into public.order_events(
    order_id, actor_id, event_type, from_status, to_status, message, metadata
  )
  values (
    p_order_id, v_washer_id, 'washer_claimed_paid_order',
    'pickup_scheduled', 'pickup_scheduled',
    'Washer claimed an order after WashMate verified the customer payment.',
    jsonb_build_object('dispatch_mode','paid_order_first_claim_wins','stripe_payment_id',v_payment.id)
  );

  update public.washer_order_broadcasts
    set claimed_at = now(), updated_at = now()
  where order_id = p_order_id;

  return query select v_order.id, v_order.order_number, v_washer_id, v_order.customer_id;
end;
$$;
revoke all on function private.wm_claim_broadcast_order_impl(uuid) from public, anon;
grant execute on function private.wm_claim_broadcast_order_impl(uuid) to authenticated;

create or replace function public.wm_claim_broadcast_order(p_order_id uuid)
returns table(order_id uuid, order_number bigint, washer_id uuid, customer_id uuid)
language sql
security invoker
set search_path = ''
as $$
  select * from private.wm_claim_broadcast_order_impl(p_order_id);
$$;
revoke all on function public.wm_claim_broadcast_order(uuid) from public, anon;
grant execute on function public.wm_claim_broadcast_order(uuid) to authenticated;

comment on function public.wm_claim_broadcast_order(uuid) is
  'Atomic first-claim-wins assignment for a washer broadcast, requiring a verified paid Stripe order and confirmed pickup reservation.';
