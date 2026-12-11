create or replace function public.my_laundromat_partner()
returns table(id uuid,business_name text,address jsonb,status text)
language sql stable security definer set search_path = ''
as $$
  select lp.id,lp.business_name,lp.address,lp.status
  from public.laundromat_partners lp
  where lp.owner_user_id = auth.uid()
  limit 1;
$$;
revoke all on function public.my_laundromat_partner() from public, anon;
grant execute on function public.my_laundromat_partner() to authenticated;
