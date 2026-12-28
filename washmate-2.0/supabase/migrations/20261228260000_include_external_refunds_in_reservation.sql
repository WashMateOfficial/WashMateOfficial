-- Include Square Dashboard refunds in the refundable balance so new WashMate
-- refund requests cannot exceed the amount still refundable at Square.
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
  v_online_payment_verified boolean;
begin
  if p_requested_amount_cents is null or p_requested_amount_cents <= 0
     or p_reason is null or length(p_reason) < 5 then
    raise exception 'Invalid refund request details';
  end if;

  select * into v_payment
  from public.payments
  where id = p_payment_id and order_id = p_order_id and customer_id = p_customer_id
  for update;

  if not found or v_payment.status not in ('succeeded','partially_refunded') then
    raise exception 'Payment is not eligible for an online refund request';
  end if;

  v_online_payment_verified :=
    (v_payment.payment_provider = 'square' and v_payment.square_payment_id is not null)
    or
    (v_payment.payment_provider = 'stripe' and v_payment.stripe_payment_intent_id is not null);

  if not v_online_payment_verified then
    raise exception 'Payment is not eligible for an online refund request';
  end if;

  select coalesce(sum(r.requested_amount_cents), 0) into v_reserved
  from public.refund_requests r
  where r.payment_id = p_payment_id
    and r.status in ('pending_review','approved','processing','succeeded')
    and not exists (
      select 1 from public.square_refunds sr
      where sr.refund_request_id = r.id
    );

  if v_payment.payment_provider = 'square' then
    select v_reserved + coalesce(sum(sr.amount_cents), 0) into v_reserved
    from public.square_refunds sr
    where sr.payment_id = p_payment_id
      and sr.status in ('PENDING','COMPLETED');
  end if;

  if p_requested_amount_cents > v_payment.amount_cents - v_reserved then
    raise exception 'Requested refund exceeds the remaining refundable amount';
  end if;

  insert into public.refund_requests(
    ticket_id,payment_id,order_id,customer_id,requested_amount_cents,reason,status
  ) values (
    p_ticket_id,p_payment_id,p_order_id,p_customer_id,p_requested_amount_cents,p_reason,'pending_review'
  ) returning id into v_refund_id;

  return v_refund_id;
end;
$$;

revoke all on function public.wm_reserve_refund_request(uuid,uuid,uuid,uuid,integer,text) from public, anon, authenticated;
grant execute on function public.wm_reserve_refund_request(uuid,uuid,uuid,uuid,integer,text) to service_role;
