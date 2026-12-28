-- Let the assigned washer complete pickup from the en-route state in one action.
-- Keep support for existing orders that already recorded arrived_at_pickup.
create or replace function private.wm_complete_pickup_progress(p_order_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_provider_id uuid := auth.uid();
  v_updated integer;
begin
  if v_provider_id is null or not exists (
    select 1 from public.profiles p
    where p.id = v_provider_id and p.role = 'provider'
  ) then
    raise exception 'Only the assigned washer can update this order';
  end if;

  update public.orders
  set status = 'picked_up', updated_at = now()
  where id = p_order_id
    and provider_id = v_provider_id
    and status in ('en_route_to_pickup','arrived_at_pickup');

  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception 'This order is not ready for pickup completion or is not assigned to you';
  end if;
  return true;
end;
$$;

revoke all on function private.wm_complete_pickup_progress(uuid) from public, anon, authenticated;
grant execute on function private.wm_complete_pickup_progress(uuid) to authenticated;

create or replace function public.wm_mark_order_pickup_completed(p_order_id uuid)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  select private.wm_complete_pickup_progress(p_order_id);
$$;

revoke all on function public.wm_mark_order_pickup_completed(uuid) from public, anon;
grant execute on function public.wm_mark_order_pickup_completed(uuid) to authenticated;
