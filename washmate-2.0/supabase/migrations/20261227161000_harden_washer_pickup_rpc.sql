-- Harden pickup progress RPCs: keep the public wrappers SECURITY INVOKER.
-- The private helper performs its own auth.uid(), provider-role, assigned-order,
-- and expected-status checks. Grant only the authenticated role access to it.

grant execute on function private.wm_advance_pickup_progress(uuid,text,text) to authenticated;

create or replace function public.wm_mark_order_en_route_to_pickup(p_order_id uuid)
returns boolean
language sql
set search_path = ''
as $$ select private.wm_advance_pickup_progress(p_order_id, 'pickup_scheduled', 'en_route_to_pickup'); $$;

create or replace function public.wm_mark_order_arrived_at_pickup(p_order_id uuid)
returns boolean
language sql
set search_path = ''
as $$ select private.wm_advance_pickup_progress(p_order_id, 'en_route_to_pickup', 'arrived_at_pickup'); $$;

create or replace function public.wm_mark_order_pickup_completed(p_order_id uuid)
returns boolean
language sql
set search_path = ''
as $$ select private.wm_advance_pickup_progress(p_order_id, 'arrived_at_pickup', 'picked_up'); $$;

revoke all on function public.wm_mark_order_en_route_to_pickup(uuid) from public, anon;
revoke all on function public.wm_mark_order_arrived_at_pickup(uuid) from public, anon;
revoke all on function public.wm_mark_order_pickup_completed(uuid) from public, anon;
grant execute on function public.wm_mark_order_en_route_to_pickup(uuid) to authenticated;
grant execute on function public.wm_mark_order_arrived_at_pickup(uuid) to authenticated;
grant execute on function public.wm_mark_order_pickup_completed(uuid) to authenticated;
