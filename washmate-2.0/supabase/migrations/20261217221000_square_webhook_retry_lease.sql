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
  insert into public.square_payment_events(event_id,event_type,merchant_id,payment_id,processing_status,attempts,processed_at)
  values (p_event_id,p_event_type,p_merchant_id,p_payment_id,'processing',1,now())
  on conflict (event_id) do update
    set processing_status='processing',
        attempts=public.square_payment_events.attempts+1,
        processed_at=now(),
        last_error=null
    where public.square_payment_events.processing_status='failed'
       or (public.square_payment_events.processing_status='processing'
           and public.square_payment_events.processed_at < now() - interval '5 minutes')
  returning event_id into v_claimed;
  return v_claimed is not null;
end;
$$;
