create policy "Partner owners can review washer access requests"
  on public.washer_laundromat_access for select to authenticated
  using (exists (
    select 1 from public.laundromat_partners lp
    where lp.id = partner_id and lp.owner_user_id = (select auth.uid()) and lp.status = 'approved'
  ));
