-- Record every order creation and status transition in the durable order timeline.
create or replace function private.log_washmate_order_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.order_events(order_id,actor_id,event_type,from_status,to_status,message,metadata)
    values(new.id,auth.uid(),'order_created',null,new.status,'WashMate pickup request recorded.',jsonb_build_object(
      'customer_id',new.customer_id,'provider_id',new.provider_id,'pickup_batch_id',new.pickup_batch_id
    ));
  elsif old.status is distinct from new.status then
    insert into public.order_events(order_id,actor_id,event_type,from_status,to_status,message,metadata)
    values(new.id,auth.uid(),'status_changed',old.status,new.status,
      'Order status changed from ' || old.status || ' to ' || new.status || '.',
      jsonb_build_object('provider_id',new.provider_id,'pickup_batch_id',new.pickup_batch_id));
  end if;
  return new;
end;
$$;
revoke all on function private.log_washmate_order_status() from public,anon,authenticated;

drop trigger if exists washmate_order_status_audit on public.orders;
create trigger washmate_order_status_audit
after insert or update of status on public.orders
for each row execute function private.log_washmate_order_status();
