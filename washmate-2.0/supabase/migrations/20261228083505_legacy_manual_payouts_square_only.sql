-- Restrict the legacy manual payout batch workflow to historical Square payments.
-- Stripe-connected washer earnings must be transferred only through the Stripe Connect release route.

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
  if coalesce(trim(p_payout_provider), '') not in ('manual_ach','square_payroll','check','other') then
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
        where p.order_id = e.order_id and p.payment_provider = 'square'
      )
  ) then
    raise exception 'Stripe earnings must be released through Stripe Connect; manual payout batches are reserved for historical Square payments';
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