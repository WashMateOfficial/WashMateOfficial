alter table public.square_payment_events
  add column if not exists processing_status text not null default 'processed'
    check (processing_status in ('processing','processed','failed')),
  add column if not exists attempts integer not null default 1 check (attempts > 0),
  add column if not exists last_error text;

create or replace function public.wm_claim_square_webhook_event(
  p_event_id text, p_event_type text, p_merchant_id text, p_payment_id text
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_claimed text;
begin
  if (select auth.jwt() ->> 'role') <> 'service_role' then
    raise exception 'Trusted server role required';
  end if;
  insert into public.square_payment_events(event_id,event_type,merchant_id,payment_id,processing_status,attempts)
  values (p_event_id,p_event_type,p_merchant_id,p_payment_id,'processing',1)
  on conflict (event_id) do update
    set processing_status='processing',
        attempts=public.square_payment_events.attempts+1,
        last_error=null
    where public.square_payment_events.processing_status='failed'
  returning event_id into v_claimed;
  return v_claimed is not null;
end;
$$;
revoke all on function public.wm_claim_square_webhook_event(text,text,text,text) from public,anon,authenticated;
grant execute on function public.wm_claim_square_webhook_event(text,text,text,text) to service_role;
