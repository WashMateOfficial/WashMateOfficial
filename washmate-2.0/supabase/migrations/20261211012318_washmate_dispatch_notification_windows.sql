-- Notify customers both when the one-hour pickup window is set and when pickup is completed.
alter table public.customer_notifications
  add column pickup_window_start timestamptz,
  add column pickup_window_end timestamptz,
  add constraint customer_notifications_one_hour_window check (
    (pickup_window_start is null and pickup_window_end is null) or
    (pickup_window_start is not null and pickup_window_end = pickup_window_start + interval '1 hour')
  );

create index customer_notifications_customer_created_idx
  on public.customer_notifications(customer_id, created_at desc);
create index customer_notifications_order_idx
  on public.customer_notifications(order_id);
create index pickup_batches_provider_created_idx
  on public.pickup_batches(provider_id, created_at desc);

create or replace function private.notify_customer_when_order_picked_up()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status is distinct from new.status and new.status = 'pickup_scheduled' then
    insert into public.customer_notifications(
      customer_id, order_id, notification_type, title, message,
      pickup_window_start, pickup_window_end
    )
    values (
      new.customer_id, new.id, 'pickup_window_scheduled', 'Your pickup window is set',
      'Your washer has scheduled a one-hour pickup window.',
      new.pickup_window_start, new.pickup_window_end
    );
  elsif old.status is distinct from new.status and new.status = 'picked_up' then
    insert into public.customer_notifications(
      customer_id, order_id, notification_type, title, message,
      pickup_window_start, pickup_window_end
    )
    values (
      new.customer_id, new.id, 'order_picked_up', 'Your laundry has been picked up',
      'Your WashMate washer has marked your order as picked up.',
      new.pickup_window_start, new.pickup_window_end
    );
  end if;
  return new;
end;
$$;
revoke all on function private.notify_customer_when_order_picked_up() from public, anon, authenticated;

drop policy if exists "Order participants can read orders" on public.orders;
drop policy if exists "Nearby approved providers can view eligible unclaimed orders" on public.orders;
create policy "Customers and eligible nearby providers can read orders"
  on public.orders for select to authenticated using (
    (select auth.uid()) = customer_id
    or (select auth.uid()) = provider_id
    or (
      provider_id is null and status = 'placed'
      and pickup_latitude is not null and pickup_longitude is not null
      and exists (
        select 1 from public.provider_service_locations loc
        join public.profiles p on p.id = loc.provider_id
        where loc.provider_id = (select auth.uid()) and loc.active = true and p.role = 'provider'
          and public.distance_miles(loc.latitude, loc.longitude, pickup_latitude, pickup_longitude) <= 30
      )
    )
  );

drop policy if exists "Approved providers can claim nearby unassigned orders" on public.orders;
drop policy if exists "Assigned providers can mark their pickup orders picked up" on public.orders;
create policy "Approved providers can claim and update their pickup orders"
  on public.orders for update to authenticated
  using (
    (
      provider_id is null and status = 'placed'
      and pickup_latitude is not null and pickup_longitude is not null
      and exists (
        select 1 from public.provider_service_locations loc
        join public.profiles p on p.id = loc.provider_id
        where loc.provider_id = (select auth.uid()) and loc.active = true and p.role = 'provider'
          and public.distance_miles(loc.latitude, loc.longitude, pickup_latitude, pickup_longitude) <= 30
      )
    )
    or (provider_id = (select auth.uid()) and status = 'pickup_scheduled')
  )
  with check (
    provider_id = (select auth.uid())
    and status in ('pickup_scheduled','picked_up')
    and pickup_batch_id is not null
    and pickup_window_start is not null
    and pickup_window_end = pickup_window_start + interval '1 hour'
  );
