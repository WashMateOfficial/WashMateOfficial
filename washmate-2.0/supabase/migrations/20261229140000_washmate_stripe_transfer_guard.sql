-- Guard Stripe Connect washer transfers at the database boundary.
-- The application still verifies the live Stripe capability and active disputes;
-- this trigger ensures a transfer reference can only be persisted for an eligible
-- delivered, paid, non-test order with an active recipient and no open refund.

create unique index if not exists contractor_earnings_stripe_transfer_id_uidx
  on public.contractor_earnings (stripe_transfer_id)
  where stripe_transfer_id is not null;

create or replace function private.wm_validate_stripe_transfer_release()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.stripe_transfer_id is not null then
    if new.stripe_transfer_id is distinct from old.stripe_transfer_id then
      raise exception 'A recorded Stripe transfer ID is immutable';
    end if;
    -- Refund/dispute recovery may legitimately move an already-transferred
    -- earning from paid to held or reversed; do not re-run first-release checks.
    return new;
  end if;

  if new.stripe_transfer_id is null then
    return new;
  end if;

  if new.status not in ('paid','held','reversed') then
    raise exception 'A Stripe transfer reference requires a paid, held, or reversed earning state';
  end if;

  if not exists (
    select 1
    from public.orders o
    join public.payments p on p.order_id = o.id
    where o.id = new.order_id
      and o.provider_id = new.contractor_id
      and o.status = 'delivered'
      and o.is_test = false
      and p.provider_id = new.contractor_id
      and p.payment_provider = 'stripe'
      and p.status = 'succeeded'
      and p.is_test = false
      and p.stripe_charge_id is not null
      and lower(p.currency) = lower(new.currency)
  ) then
    raise exception 'Stripe washer transfers require a delivered, fully paid production order assigned to the earning owner';
  end if;

  if new.status = 'paid' and exists (
    select 1 from public.refund_requests r
    where r.order_id = new.order_id
      and r.status in ('pending_review','approved','processing','succeeded')
  ) then
    raise exception 'A pending or completed refund blocks Stripe washer transfer release';
  end if;

  if not exists (
    select 1 from public.stripe_connected_accounts a
    where a.provider_id = new.contractor_id
      and a.account_status = 'active'
      and a.transfers_status = 'active'
  ) then
    raise exception 'An active Stripe recipient account is required before washer transfer release';
  end if;

  return new;
end;
$$;

drop trigger if exists wm_validate_stripe_transfer_release_before_write
  on public.contractor_earnings;

create trigger wm_validate_stripe_transfer_release_before_write
before insert or update of stripe_transfer_id, status
on public.contractor_earnings
for each row
execute function private.wm_validate_stripe_transfer_release();

revoke all on function private.wm_validate_stripe_transfer_release() from public, anon, authenticated;

comment on index public.contractor_earnings_stripe_transfer_id_uidx is
  'Prevents one Stripe Connect transfer from being recorded against multiple WashMate earnings.';
