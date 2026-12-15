create or replace function public.wm_admin_update_square_commission(
  p_commission_rate_bps integer, p_admin_id uuid
)
returns table(commission_rate_bps integer, version integer)
language plpgsql security definer set search_path = ''
as $$
declare v_previous integer; v_version integer;
begin
  if (select auth.jwt() ->> 'role') <> 'service_role' then raise exception 'Trusted server role required'; end if;
  if p_admin_id is null or not exists(select 1 from public.profiles where id=p_admin_id and role='admin') then
    raise exception 'Administrator role required';
  end if;
  if p_commission_rate_bps is null or p_commission_rate_bps < 0 or p_commission_rate_bps > 9000 then
    raise exception 'Commission must be between 0 and 9000 basis points';
  end if;
  select commission_rate_bps into v_previous from public.square_commission_settings where singleton=true for update;
  if not found then raise exception 'Commission settings are not initialized'; end if;
  update public.square_commission_settings
    set commission_rate_bps=p_commission_rate_bps, version=version+1, updated_by=p_admin_id, updated_at=now()
    where singleton=true returning square_commission_settings.version into v_version;
  insert into public.square_commission_audit(previous_rate_bps,new_rate_bps,changed_by)
    values(v_previous,p_commission_rate_bps,p_admin_id);
  return query select p_commission_rate_bps,v_version;
end;
$$;
revoke all on function public.wm_admin_update_square_commission(integer,uuid) from public, anon, authenticated;
grant execute on function public.wm_admin_update_square_commission(integer,uuid) to service_role;
