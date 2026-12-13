drop function if exists public.my_laundromat_partner();
create function public.my_laundromat_partner()
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'id', lp.id,
    'business_name', lp.business_name,
    'address', lp.address,
    'status', lp.status
  )
  from public.laundromat_partners lp
  where private.is_laundromat_partner_owner(lp.id)
  limit 1;
$$;
revoke all on function public.my_laundromat_partner() from public, anon;
grant execute on function public.my_laundromat_partner() to authenticated;

drop policy if exists "Owners and the public can view approved laundromat directory fields" on public.laundromat_partners;
create policy "Approved laundromats are visible publicly"
  on public.laundromat_partners for select to anon
  using (status = 'approved');
create policy "Owners and approved laundromats are visible to signed-in users"
  on public.laundromat_partners for select to authenticated
  using (status = 'approved' or private.is_laundromat_partner_owner(id));
