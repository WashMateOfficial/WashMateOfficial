-- WashMate sequential pickup milestones and customer-visible event timeline.
-- Staging-first additive workflow; existing delivery progress remains intact.

alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders add constraint orders_status_check check (
  status = any (array[
    'pending_payment','placed','accepted','pickup_scheduled',
    'en_route_to_pickup','arrived_at_pickup','picked_up','processing',
    'ready','out_for_delivery','delivered','cancelled','refunded'
  ]::text[])
);

-- Record every order status change once, with the authenticated actor and exact DB timestamp.
create or replace function private.wm_record_order_status_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_message text;
begin
  if old.status is not distinct from new.status then
    return new;
  end if;

  v_message := case new.status
    when 'pickup_scheduled' then 'A washer has been assigned and pickup is scheduled.'
    when 'en_route_to_pickup' then 'Your washer is on the way to your pickup address.'
    when 'arrived_at_pickup' then 'Your washer has arrived at the pickup location.'
    when 'picked_up' then 'Your laundry pickup is complete.'
    when 'processing' then 'Your laundry is now being washed.'
    when 'ready' then 'Your laundry is clean and ready for return delivery.'
    when 'out_for_delivery' then 'Your laundry is on the way back to you.'
    when 'delivered' then 'Your laundry has been delivered.'
    else 'Your order status has been updated.'
  end;

  insert into public.order_events (
    order_id, actor_id, event_type, from_status, to_status, message, metadata
  ) values (
    new.id,
    coalesce(auth.uid(), new.provider_id, new.customer_id),
    'order_status_changed',
    old.status,
    new.status,
    v_message,
    jsonb_build_object('recorded_by', 'database_status_trigger')
  );

  return new;
end;
$$;

revoke all on function private.wm_record_order_status_event() from public, anon, authenticated;
drop trigger if exists wm_record_order_status_event on public.orders;
create trigger wm_record_order_status_event
after update of status on public.orders
for each row execute function private.wm_record_order_status_event();

-- Notify customers at the new pickup milestones as well as the existing wash/delivery milestones.
create or replace function private.notify_customer_order_progress()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_title text;
  v_message text;
begin
  if old.status is not distinct from new.status then return new; end if;

  case new.status
    when 'pickup_scheduled' then
      v_title := 'A washer has been assigned';
      v_message := 'Your WashMate washer is assigned and your pickup is scheduled.';
    when 'en_route_to_pickup' then
      v_title := 'Your washer is on the way';
      v_message := 'Your WashMate washer has started traveling to your pickup address.';
    when 'arrived_at_pickup' then
      v_title := 'Your washer has arrived';
      v_message := 'Your washer has arrived at your pickup location.';
    when 'picked_up' then
      v_title := 'Your laundry has been picked up';
      v_message := 'Your WashMate washer has completed the pickup.';
    when 'processing' then
      v_title := 'Your laundry is being washed';
      v_message := 'Your washer has started washing and folding your order.';
    when 'ready' then
      v_title := 'Your laundry is ready';
      v_message := 'Your order is clean, folded, and being prepared for return.';
    when 'out_for_delivery' then
      v_title := 'Your WashMate order is on the way';
      v_message := 'Your washer is in route. Your estimated drop-off window is ' ||
        to_char(new.delivery_window_start at time zone 'America/Chicago', 'Mon FMDD, FMHH12:MI AM') ||
        ' – ' ||
        to_char(new.delivery_window_end at time zone 'America/Chicago', 'FMHH12:MI AM') || ' Central.';
    when 'delivered' then
      v_title := 'Your laundry has been delivered';
      v_message := 'Your WashMate order has been marked delivered. Thank you for choosing WashMate.';
    else
      return new;
  end case;

  insert into public.customer_notifications (
    customer_id, order_id, notification_type, title, message,
    delivery_window_start, delivery_window_end
  ) values (
    new.customer_id, new.id, 'order_' || new.status, v_title, v_message,
    new.delivery_window_start, new.delivery_window_end
  );
  return new;
end;
$$;

revoke all on function private.notify_customer_order_progress() from public, anon, authenticated;
drop trigger if exists notify_customer_order_progress on public.orders;
create trigger notify_customer_order_progress
after update of status on public.orders
for each row execute function private.notify_customer_order_progress();

-- The pickup portion is deliberately sequential and can only be advanced by the assigned provider.
create or replace function private.wm_advance_pickup_progress(
  p_order_id uuid,
  p_expected_status text,
  p_next_status text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_provider_id uuid := auth.uid();
  v_updated integer;
begin
  if v_provider_id is null or not exists (
    select 1 from public.profiles p where p.id = v_provider_id and p.role = 'provider'
  ) then
    raise exception 'Only the assigned washer can update this order';
  end if;

  if not (
    (p_expected_status = 'pickup_scheduled' and p_next_status = 'en_route_to_pickup') or
    (p_expected_status = 'en_route_to_pickup' and p_next_status = 'arrived_at_pickup') or
    (p_expected_status = 'arrived_at_pickup' and p_next_status = 'picked_up')
  ) then
    raise exception 'This pickup progress transition is not allowed';
  end if;

  update public.orders
  set status = p_next_status, updated_at = now()
  where id = p_order_id
    and provider_id = v_provider_id
    and status = p_expected_status;

  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception 'This order is not at the expected pickup stage or is not assigned to you';
  end if;
  return true;
end;
$$;

revoke all on function private.wm_advance_pickup_progress(uuid,text,text) from public, anon, authenticated;

create or replace function public.wm_mark_order_en_route_to_pickup(p_order_id uuid)
returns boolean
language sql
security definer
set search_path = ''
as $$ select private.wm_advance_pickup_progress(p_order_id, 'pickup_scheduled', 'en_route_to_pickup'); $$;

create or replace function public.wm_mark_order_arrived_at_pickup(p_order_id uuid)
returns boolean
language sql
security definer
set search_path = ''
as $$ select private.wm_advance_pickup_progress(p_order_id, 'en_route_to_pickup', 'arrived_at_pickup'); $$;

create or replace function public.wm_mark_order_pickup_completed(p_order_id uuid)
returns boolean
language sql
security definer
set search_path = ''
as $$ select private.wm_advance_pickup_progress(p_order_id, 'arrived_at_pickup', 'picked_up'); $$;

revoke all on function public.wm_mark_order_en_route_to_pickup(uuid) from public, anon;
revoke all on function public.wm_mark_order_arrived_at_pickup(uuid) from public, anon;
revoke all on function public.wm_mark_order_pickup_completed(uuid) from public, anon;
grant execute on function public.wm_mark_order_en_route_to_pickup(uuid) to authenticated;
grant execute on function public.wm_mark_order_arrived_at_pickup(uuid) to authenticated;
grant execute on function public.wm_mark_order_pickup_completed(uuid) to authenticated;

-- Enable customer timeline updates over Realtime; RLS on order_events still controls row visibility.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'order_events'
     ) then
    alter publication supabase_realtime add table public.order_events;
  end if;
end;
$$;
