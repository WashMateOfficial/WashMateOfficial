-- A contractor earning may be approved only while the underlying customer
-- payment remains fully succeeded and no refund is pending or completed.
create or replace function public.wm_approve_contractor_earning(
  p_earning_id uuid,
  p_admin_id uuid
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_earning public.contractor_earnings%rowtype;
  v_order_status text;
  v_payment_status text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Trusted server role required';
  end if;
  if p_admin_id is null or not exists (
    select 1 from public.profiles where id = p_admin_id and role = 'admin'
  ) then
    raise exception 'Administrator approval is required';
  end if;
  perform set_config('request.jwt.claim.sub', p_admin_id::text, true);

  select * into v_earning
  from public.contractor_earnings
  where id = p_earning_id and status = 'pending'
  for update;
  if not found then
    raise exception 'Only pending contractor earnings can be approved';
  end if;

  select status into v_order_status
  from public.orders where id = v_earning.order_id;
  if v_order_status is distinct from 'delivered' then
    raise exception 'Contractor earnings can be approved only after the order is delivered';
  end if;

  select status into v_payment_status
  from public.payments
  where order_id = v_earning.order_id and payment_provider = 'square'
  order by created_at desc
  limit 1;
  if v_payment_status is distinct from 'succeeded' then
    raise exception 'Contractor earnings require a fully succeeded, unrefunded customer payment';
  end if;

  if exists (
    select 1 from public.refund_requests
    where order_id = v_earning.order_id
      and status in ('pending_review','approved','processing','succeeded')
  ) or exists (
    select 1 from public.square_refunds
    where order_id = v_earning.order_id and status in ('PENDING','COMPLETED')
  ) then
    raise exception 'A customer or Square refund is pending or has completed; staff must reconcile it before approving contractor earnings';
  end if;

  update public.contractor_earnings
  set status = 'approved', approved_at = now(), held_reason = null, updated_at = now()
  where id = p_earning_id and status = 'pending';

  return true;
end;
$$;

revoke all on function public.wm_approve_contractor_earning(uuid,uuid) from public, anon, authenticated;
grant execute on function public.wm_approve_contractor_earning(uuid,uuid) to service_role;
