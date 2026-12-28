-- Cancelled/refunded orders must never leave unpaid contractor earnings payable.
create or replace function private.wm_hold_contractor_earning_on_order_cancel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status is distinct from new.status
     and new.status in ('cancelled','refunded') then
    update public.contractor_earnings
    set status = 'held',
        held_reason = 'Order was cancelled or refunded; staff reconciliation required before contractor payout.',
        updated_at = now()
    where order_id = new.id
      and status in ('pending','approved','scheduled');
  end if;
  return new;
end;
$$;

revoke all on function private.wm_hold_contractor_earning_on_order_cancel() from public, anon, authenticated;
drop trigger if exists wm_hold_contractor_earning_on_order_cancel on public.orders;
create trigger wm_hold_contractor_earning_on_order_cancel
after update of status on public.orders
for each row execute function private.wm_hold_contractor_earning_on_order_cancel();
