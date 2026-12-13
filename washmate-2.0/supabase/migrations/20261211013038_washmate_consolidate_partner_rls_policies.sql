-- Consolidate overlapping RLS policies without changing who can see or change rows.
drop policy if exists "Approved partner equipment is visible to washers" on public.laundromat_equipment;
drop policy if exists "Laundromat owners manage their own equipment" on public.laundromat_equipment;
create policy "Washers and partner owners can view approved laundromat equipment"
  on public.laundromat_equipment for select to authenticated
  using (
    exists (select 1 from public.laundromat_partners lp where lp.id = partner_id and lp.status = 'approved')
    and (active = true or private.is_laundromat_partner_owner(partner_id))
  );
create policy "Partner owners add equipment"
  on public.laundromat_equipment for insert to authenticated
  with check (private.is_laundromat_partner_owner(partner_id) and exists (
    select 1 from public.laundromat_partners lp where lp.id = partner_id and lp.status = 'approved'
  ));
create policy "Partner owners update equipment"
  on public.laundromat_equipment for update to authenticated
  using (private.is_laundromat_partner_owner(partner_id) and exists (
    select 1 from public.laundromat_partners lp where lp.id = partner_id and lp.status = 'approved'
  ))
  with check (private.is_laundromat_partner_owner(partner_id) and exists (
    select 1 from public.laundromat_partners lp where lp.id = partner_id and lp.status = 'approved'
  ));
create policy "Partner owners remove equipment"
  on public.laundromat_equipment for delete to authenticated
  using (private.is_laundromat_partner_owner(partner_id) and exists (
    select 1 from public.laundromat_partners lp where lp.id = partner_id and lp.status = 'approved'
  ));

drop policy if exists "Owners can read their laundromat application" on public.laundromat_partners;
drop policy if exists "Approved laundromat partners are publicly discoverable" on public.laundromat_partners;
create policy "Owners and the public can view approved laundromat directory fields"
  on public.laundromat_partners for select to anon, authenticated
  using (status = 'approved' or private.is_laundromat_partner_owner(id));

drop policy if exists "Owners can edit pending laundromat applications" on public.laundromat_partners;
drop policy if exists "Admins review laundromat partner applications" on public.laundromat_partners;
create policy "Owners or admins update laundromat applications"
  on public.laundromat_partners for update to authenticated
  using (
    (private.is_laundromat_partner_owner(id) and status in ('pending','under_review'))
    or exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin')
  )
  with check (
    (private.is_laundromat_partner_owner(id) and status in ('pending','under_review') and reviewed_by is null and reviewed_at is null)
    or exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin')
  );

drop policy if exists "Partner owners can review washer access requests" on public.washer_laundromat_access;
drop policy if exists "Washers view and request their laundromat access" on public.washer_laundromat_access;
drop policy if exists "Washers view and request laundromat access" on public.washer_laundromat_access;
create policy "Washer and laundromat participants view access requests"
  on public.washer_laundromat_access for select to authenticated
  using ((select auth.uid()) = provider_id or private.is_laundromat_partner_owner(partner_id));
