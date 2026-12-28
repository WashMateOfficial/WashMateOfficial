-- Retire the legacy single-washer Square-connected assignment function.
-- New orders are broadcast to all approved washers and claimed first-winner-wins.
create or replace function public.wm_reserve_square_washer(p_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'This legacy Square-connected assignment path is retired. WashMate orders must use the approved-washer broadcast and first-claim workflow.';
end;
$$;

revoke all on function public.wm_reserve_square_washer(uuid) from public, anon, authenticated, service_role;
