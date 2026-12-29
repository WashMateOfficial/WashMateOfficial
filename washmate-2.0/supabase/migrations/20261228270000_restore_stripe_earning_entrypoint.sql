-- Keep the public service-role compatibility RPC aligned with the Stripe-native
-- private implementation used by the atomic washer-claim transaction. Older
-- Square-only revisions of this wrapper must not reject valid Stripe payments.
create or replace function public.wm_create_contractor_earning_for_paid_order(p_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Trusted server role required';
  end if;

  return private.wm_create_contractor_earning_for_paid_order_impl(p_order_id);
end;
$function$;

revoke all on function public.wm_create_contractor_earning_for_paid_order(uuid)
  from public, anon, authenticated;
grant execute on function public.wm_create_contractor_earning_for_paid_order(uuid)
  to service_role;
