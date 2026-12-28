-- Admin-controlled contractor payout batches. This records external/manual
-- payouts only; it does not move money or store contractor bank details.

alter table public.contractor_earnings
  add column if not exists failure_reason text;

create table if not exists public.contractor_payout_batch_events (
  id bigint generated always as identity primary key,
  payout_batch_id uuid not null references public.contractor_payout_batches(id) on delete restrict,
  actor_id uuid references public.profiles(id) on delete set null,
  event_type text not null,
  from_status text,
  to_status text,
  total_amount_cents bigint,
  reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists contractor_payout_batch_events_batch_idx
  on public.contractor_payout_batch_events(payout_batch_id, created_at);
alter table public.contractor_payout_batch_events enable row level security;
revoke all on public.contractor_payout_batch_events from public, anon, authenticated;
grant all on public.contractor_payout_batch_events to service_role;

create or replace function private.wm_guard_contractor_earning_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.order_id is distinct from old.order_id
     or new.contractor_id is distinct from old.contractor_id
     or new.currency is distinct from old.currency
     or new.amount_cents is distinct from old.amount_cents
     or new.pricing_version is distinct from old.pricing_version
     or new.adjustment_of is distinct from old.adjustment_of then
    raise exception 'Contractor earning allocation is immutable; create an adjustment entry instead';
  end if;

  if old.status in ('paid','reversed') then
    raise exception 'Paid or reversed contractor earnings are immutable';
  end if;

  if new.status is distinct from old.status and not (
    (old.status = 'pending' and new.status in ('approved','held','reversed')) or
    (old.status = 'approved' and new.status in ('scheduled','held','reversed')) or
    (old.status = 'scheduled' and new.status in ('paid','failed','held')) or
    (old.status = 'failed' and new.status in ('scheduled','held','reversed')) or
    (old.status = 'held' and new.status in ('pending','approved','reversed'))
  ) then
    raise exception 'Invalid contractor earning status transition: % to %', old.status, new.status;
  end if;

  if new.status = 'approved' and new.approved_at is null then
    new.approved_at := now();
  elsif new.status = 'scheduled' then
    if new.payout_batch_id is null or coalesce(trim(new.payout_provider), '') = '' then
      raise exception 'A payout batch and provider are required before scheduling contractor earnings';
    end if;
    new.scheduled_at := coalesce(new.scheduled_at, now());
    new.failure_reason := null;
  elsif new.status = 'paid' then
    if coalesce(trim(new.payout_reference), '') = '' or coalesce(trim(new.payout_provider), '') = '' then
      raise exception 'A confirmed payout provider and reference are required before marking an earning paid';
    end if;
    new.paid_at := coalesce(new.paid_at, now());
    new.failure_reason := null;
  elsif new.status = 'failed' then
    if coalesce(trim(new.failure_reason), '') = '' then
      raise exception 'A documented failure reason is required';
    end if;
    new.failed_at := coalesce(new.failed_at, now());
  elsif new.status = 'held' and coalesce(trim(new.held_reason), '') = '' then
    raise exception 'A documented reason is required to hold contractor earnings';
  end if;

  if new.status in ('pending','approved','scheduled','paid','failed') then
    new.held_reason := null;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

create or replace function private.wm_audit_contractor_earning_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status
     or new.payout_batch_id is distinct from old.payout_batch_id
     or new.payout_reference is distinct from old.payout_reference
     or new.payout_provider is distinct from old.payout_provider
     or new.failure_reason is distinct from old.failure_reason
     or new.held_reason is distinct from old.held_reason then
    insert into public.contractor_earning_events(
      earning_id, actor_id, event_type, from_status, to_status,
      amount_cents, reason, provider_reference, metadata
    ) values (
      new.id, auth.uid(), 'earning_updated', old.status, new.status,
      new.amount_cents, coalesce(new.failure_reason, new.held_reason),
      new.payout_reference,
      jsonb_build_object(
        'payout_batch_id', new.payout_batch_id,
        'payout_provider', new.payout_provider
      )
    );
  end if;
  return new;
end;
$$;

create or replace function private.wm_audit_contractor_payout_batch()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.contractor_payout_batch_events(
    payout_batch_id, actor_id, event_type, from_status, to_status,
    total_amount_cents, reason, metadata
  ) values (
    new.id, auth.uid(),
    case when tg_op = 'INSERT' then 'batch_created' else 'batch_updated' end,
    case when tg_op = 'INSERT' then null else old.status end,
    new.status,
    new.total_amount_cents,
    null,
    jsonb_build_object('payout_provider', new.payout_provider, 'external_batch_reference', new.external_batch_reference)
  );
  return new;
end;
$$;

revoke all on function private.wm_audit_contractor_payout_batch() from public, anon, authenticated;
drop trigger if exists wm_audit_contractor_payout_batch on public.contractor_payout_batches;
create trigger wm_audit_contractor_payout_batch
after insert or update on public.contractor_payout_batches
for each row execute function private.wm_audit_contractor_payout_batch();

create or replace function public.wm_create_contractor_payout_batch(
  p_earning_ids uuid[],
  p_payout_provider text,
  p_admin_id uuid
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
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
          and prior_batch.status in ('failed','partially_failed')
      )
    );
  get diagnostics v_updated = row_count;
  if v_updated <> cardinality(p_earning_ids) then
    raise exception 'Payout batch could not reserve every selected earning';
  end if;

  return v_batch_id;
end;
$$;

create or replace function public.wm_approve_contractor_payout_batch(
  p_batch_id uuid,
  p_admin_id uuid
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch public.contractor_payout_batches%rowtype;
  v_count integer;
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
  perform set_config('request.jwt.claim.sub', p_admin_id::text, true);

  select * into v_batch from public.contractor_payout_batches
  where id = p_batch_id for update;
  if not found or v_batch.status <> 'draft' then
    raise exception 'Only a draft payout batch can be approved';
  end if;

  select count(*), coalesce(sum(amount_cents), 0)
  into v_count, v_total
  from public.contractor_earnings
  where payout_batch_id = p_batch_id and status in ('approved','failed');

  if v_count < 1 or v_total <> v_batch.total_amount_cents then
    raise exception 'Payout batch entries or total no longer match the draft';
  end if;

  update public.contractor_payout_batches
  set status = 'approved', approved_by = p_admin_id, approved_at = now(), updated_at = now()
  where id = p_batch_id and status = 'draft';

  update public.contractor_earnings
  set status = 'scheduled', scheduled_at = now(), updated_at = now()
  where payout_batch_id = p_batch_id and status in ('approved','failed');
  get diagnostics v_updated = row_count;
  if v_updated <> v_count then
    raise exception 'Not every payout batch entry could be scheduled';
  end if;

  return true;
end;
$$;

create or replace function public.wm_cancel_contractor_payout_batch(
  p_batch_id uuid,
  p_admin_id uuid
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch public.contractor_payout_batches%rowtype;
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

  select * into v_batch from public.contractor_payout_batches
  where id = p_batch_id for update;
  if not found or v_batch.status not in ('draft','approved','processing') then
    raise exception 'Only a draft, approved, or processing batch can be cancelled';
  end if;
  if v_batch.status = 'processing' and exists (
    select 1 from public.contractor_earnings
    where payout_batch_id = p_batch_id and status = 'paid'
  ) then
    raise exception 'A batch with recorded successful payouts cannot be cancelled';
  end if;

  if v_batch.status in ('approved','processing') then
    update public.contractor_earnings
    set status = 'failed',
        failure_reason = 'Payout batch cancelled by administrator before external payment.',
        failed_at = now(),
        updated_at = now()
    where payout_batch_id = p_batch_id and status = 'scheduled';
  end if;

  update public.contractor_payout_batches
  set status = 'cancelled', updated_at = now()
  where id = p_batch_id and status in ('draft','approved','processing');

  return true;
end;
$$;

create or replace function public.wm_record_contractor_payout_result(
  p_earning_id uuid,
  p_result text,
  p_payout_reference text,
  p_failure_reason text,
  p_admin_id uuid
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_earning public.contractor_earnings%rowtype;
  v_batch public.contractor_payout_batches%rowtype;
  v_batch_id uuid;
  v_scheduled integer;
  v_paid integer;
  v_failed integer;
  v_held integer;
  v_next_batch_status text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Trusted server role required';
  end if;
  if p_admin_id is null or not exists (
    select 1 from public.profiles where id = p_admin_id and role = 'admin'
  ) then
    raise exception 'Administrator approval is required';
  end if;
  if p_result not in ('paid','failed') then
    raise exception 'Payout result must be paid or failed';
  end if;
  if p_result = 'paid' and coalesce(trim(p_payout_reference), '') = '' then
    raise exception 'Enter the exact external payout reference before marking an earning paid';
  end if;
  if p_result = 'failed' and coalesce(trim(p_failure_reason), '') = '' then
    raise exception 'Enter a reason for the failed payout';
  end if;
  perform set_config('request.jwt.claim.sub', p_admin_id::text, true);

  select payout_batch_id into v_batch_id
  from public.contractor_earnings
  where id = p_earning_id and status = 'scheduled';
  if v_batch_id is null then
    raise exception 'This earning is not scheduled in an active payout batch';
  end if;

  -- Lock the batch before the earning, matching the approval function's lock order.
  select * into v_batch from public.contractor_payout_batches
  where id = v_batch_id for update;
  if not found or v_batch.status not in ('approved','processing') then
    raise exception 'The payout batch is not approved for external payment';
  end if;

  select * into v_earning from public.contractor_earnings
  where id = p_earning_id and status = 'scheduled' and payout_batch_id = v_batch.id
  for update;
  if not found then
    raise exception 'This earning is no longer scheduled in the selected payout batch';
  end if;

  if p_result = 'paid' then
    update public.contractor_earnings
    set status = 'paid', payout_reference = trim(p_payout_reference),
        paid_at = now(), failure_reason = null, updated_at = now()
    where id = p_earning_id and status = 'scheduled';
  else
    update public.contractor_earnings
    set status = 'failed', failure_reason = left(trim(p_failure_reason), 1000),
        failed_at = now(), updated_at = now()
    where id = p_earning_id and status = 'scheduled';
  end if;

  if v_batch.status = 'approved' then
    update public.contractor_payout_batches
    set status = 'processing', updated_at = now()
    where id = v_batch.id and status = 'approved';
  end if;

  select
    count(*) filter (where status = 'scheduled'),
    count(*) filter (where status = 'paid'),
    count(*) filter (where status = 'failed'),
    count(*) filter (where status = 'held')
  into v_scheduled, v_paid, v_failed, v_held
  from public.contractor_earnings
  where payout_batch_id = v_batch.id;

  if v_scheduled = 0 then
    v_next_batch_status := case
      when v_held > 0 then 'partially_failed'
      when v_failed = 0 and v_paid > 0 then 'completed'
      when v_failed > 0 and v_paid > 0 then 'partially_failed'
      when v_failed > 0 then 'failed'
      else 'failed'
    end;
    update public.contractor_payout_batches
    set status = v_next_batch_status, completed_at = now(), updated_at = now()
    where id = v_batch.id and status = 'processing';
  else
    v_next_batch_status := 'processing';
  end if;

  return v_next_batch_status;
end;
$$;

revoke all on function public.wm_create_contractor_payout_batch(uuid[],text,uuid) from public, anon, authenticated;
revoke all on function public.wm_approve_contractor_payout_batch(uuid,uuid) from public, anon, authenticated;
revoke all on function public.wm_record_contractor_payout_result(uuid,text,text,text,uuid) from public, anon, authenticated;
revoke all on function public.wm_cancel_contractor_payout_batch(uuid,uuid) from public, anon, authenticated;
grant execute on function public.wm_create_contractor_payout_batch(uuid[],text,uuid) to service_role;
grant execute on function public.wm_approve_contractor_payout_batch(uuid,uuid) to service_role;
grant execute on function public.wm_record_contractor_payout_result(uuid,text,text,text,uuid) to service_role;
grant execute on function public.wm_cancel_contractor_payout_batch(uuid,uuid) to service_role;
