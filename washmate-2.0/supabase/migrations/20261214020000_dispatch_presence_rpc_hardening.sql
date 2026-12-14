create or replace function private.wm_get_washer_dispatch_availability()
returns boolean language plpgsql security definer set search_path=''
as $$
declare v_provider_id uuid:=auth.uid(); v_online boolean;
begin
  if v_provider_id is null or not exists(select 1 from public.profiles p where p.id=v_provider_id and p.role='provider') then
    raise exception 'Only approved washers can view dispatch availability';
  end if;
  select l.is_online into v_online from public.provider_service_locations l
  where l.provider_id=v_provider_id and l.active=true;
  if not found then raise exception 'Add an active service address before going online'; end if;
  return coalesce(v_online,false);
end;
$$;

create or replace function private.wm_set_washer_dispatch_availability(p_is_online boolean)
returns boolean language plpgsql security definer set search_path=''
as $$
declare v_provider_id uuid:=auth.uid();
begin
  if v_provider_id is null or not exists(select 1 from public.profiles p where p.id=v_provider_id and p.role='provider') then
    raise exception 'Only approved washers can change dispatch availability';
  end if;
  update public.provider_service_locations set is_online=p_is_online,updated_at=now()
  where provider_id=v_provider_id and active=true;
  if not found then raise exception 'Add an active service address before changing availability'; end if;
  return p_is_online;
end;
$$;

revoke all on function private.wm_get_washer_dispatch_availability() from public,anon;
revoke all on function private.wm_set_washer_dispatch_availability(boolean) from public,anon;
grant usage on schema private to authenticated;
grant execute on function private.wm_get_washer_dispatch_availability() to authenticated;
grant execute on function private.wm_set_washer_dispatch_availability(boolean) to authenticated;

create or replace function public.wm_get_washer_dispatch_availability()
returns boolean language sql security invoker set search_path=''
as $$ select private.wm_get_washer_dispatch_availability(); $$;

create or replace function public.wm_set_washer_dispatch_availability(p_is_online boolean)
returns boolean language sql security invoker set search_path=''
as $$ select private.wm_set_washer_dispatch_availability(p_is_online); $$;

revoke all on function public.wm_get_washer_dispatch_availability() from public,anon;
revoke all on function public.wm_set_washer_dispatch_availability(boolean) from public,anon;
grant execute on function public.wm_get_washer_dispatch_availability() to authenticated;
grant execute on function public.wm_set_washer_dispatch_availability(boolean) to authenticated;