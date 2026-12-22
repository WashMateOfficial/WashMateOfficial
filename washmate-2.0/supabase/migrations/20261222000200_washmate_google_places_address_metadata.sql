-- Keep Google Places coordinates only for the brief assignment calculation.
-- Place IDs are retained in the user-submitted pickup address record; coordinates
-- are removed as soon as an order is assigned or a Google-address order is cancelled.
create or replace function private.wm_clear_google_pickup_coordinates()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.pickup_address ->> 'addressSource' = 'google_places'
     and (
       (new.provider_id is not null and new.provider_id is distinct from old.provider_id)
       or (new.status in ('cancelled', 'refunded') and new.status is distinct from old.status)
     ) then
    new.pickup_latitude := null;
    new.pickup_longitude := null;
  end if;
  return new;
end;
$$;

revoke all on function private.wm_clear_google_pickup_coordinates() from public, anon, authenticated;
grant execute on function private.wm_clear_google_pickup_coordinates() to service_role;
drop trigger if exists wm_clear_google_pickup_coordinates on public.orders;
create trigger wm_clear_google_pickup_coordinates
before update of provider_id, status on public.orders
for each row execute function private.wm_clear_google_pickup_coordinates();
