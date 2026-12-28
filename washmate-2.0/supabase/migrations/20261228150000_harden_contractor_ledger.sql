-- Harden contractor earning lifecycle and make ledger transitions auditable.
-- Paid rows are immutable; corrections must be separate adjustment entries.

grant all on public.contractor_earnings to service_role;
grant all on public.contractor_payout_batches to service_role;
grant all on public.contractor_earning_events to service_role;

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
  elsif new.status = 'paid' then
    if coalesce(trim(new.payout_reference), '') = '' or coalesce(trim(new.payout_provider), '') = '' then
      raise exception 'A confirmed payout provider and reference are required before marking an earning paid';
    end if;
    new.paid_at := coalesce(new.paid_at, now());
  elsif new.status = 'failed' then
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

revoke all on function private.wm_guard_contractor_earning_update() from public, anon, authenticated;
drop trigger if exists wm_guard_contractor_earning_update on public.contractor_earnings;
create trigger wm_guard_contractor_earning_update
before update on public.contractor_earnings
for each row execute function private.wm_guard_contractor_earning_update();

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
     or new.payout_provider is distinct from old.payout_provider then
    insert into public.contractor_earning_events(
      earning_id, actor_id, event_type, from_status, to_status,
      amount_cents, reason, provider_reference, metadata
    ) values (
      new.id, auth.uid(), 'earning_updated', old.status, new.status,
      new.amount_cents, new.held_reason, new.payout_reference,
      jsonb_build_object(
        'payout_batch_id', new.payout_batch_id,
        'payout_provider', new.payout_provider
      )
    );
  end if;
  return new;
end;
$$;

revoke all on function private.wm_audit_contractor_earning_update() from public, anon, authenticated;
drop trigger if exists wm_audit_contractor_earning_update on public.contractor_earnings;
create trigger wm_audit_contractor_earning_update
after update on public.contractor_earnings
for each row execute function private.wm_audit_contractor_earning_update();

create or replace function private.wm_guard_contractor_payout_batch_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status in ('completed','partially_failed','failed','cancelled') then
    raise exception 'Completed or cancelled payout batches are immutable';
  end if;

  if new.status is distinct from old.status and not (
    (old.status = 'draft' and new.status in ('approved','cancelled')) or
    (old.status = 'approved' and new.status in ('processing','cancelled')) or
    (old.status = 'processing' and new.status in ('completed','partially_failed','failed','cancelled'))
  ) then
    raise exception 'Invalid contractor payout batch transition: % to %', old.status, new.status;
  end if;

  if new.status = 'approved' then
    if new.approved_by is null then
      raise exception 'An administrator must approve a payout batch';
    end if;
    new.approved_at := coalesce(new.approved_at, now());
  elsif new.status in ('completed','partially_failed','failed','cancelled') then
    new.completed_at := coalesce(new.completed_at, now());
  end if;

  new.updated_at := now();
  return new;
end;
$$;

revoke all on function private.wm_guard_contractor_payout_batch_update() from public, anon, authenticated;
drop trigger if exists wm_guard_contractor_payout_batch_update on public.contractor_payout_batches;
create trigger wm_guard_contractor_payout_batch_update
before update on public.contractor_payout_batches
for each row execute function private.wm_guard_contractor_payout_batch_update();

