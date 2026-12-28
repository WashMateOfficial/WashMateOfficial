-- Washers are contractors paid by WashMate outside Square.
-- Their eligibility to receive or claim work must not depend on a personal Square account.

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

-- Keep the atomic first-claim-wins behavior, but remove Square authorization as
-- an eligibility condition. The payment row still records the assigned contractor
-- for order attribution; WashMate's merchant account processes the customer charge.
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
    and p.payment_provider = 'square'
    and p.provider_id is null;
  get diagnostics v_payment_updated = row_count;
  if v_payment_updated <> 1 then
    raise exception 'The WashMate payment reservation is not ready; the order claim was rolled back';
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
