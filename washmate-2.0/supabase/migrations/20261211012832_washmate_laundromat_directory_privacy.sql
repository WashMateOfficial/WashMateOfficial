-- Keep laundromat owner contact details private while exposing only approved directory fields.
create or replace function private.is_laundromat_partner_owner(p_partner_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.laundromat_partners lp
    where lp.id = p_partner_id and lp.owner_user_id = auth.uid()
  );
$$;
revoke all on function private.is_laundromat_partner_owner(uuid) from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function private.is_laundromat_partner_owner(uuid) to authenticated;

drop policy if exists "Owners can read their laundromat application" on public.laundromat_partners;
drop policy if exists "Approved laundromat partners are publicly discoverable" on public.laundromat_partners;
drop policy if exists "Owners can edit pending laundromat applications" on public.laundromat_partners;
create policy "Owners can read their laundromat application"
  on public.laundromat_partners for select to authenticated
  using (private.is_laundromat_partner_owner(id));
create policy "Approved laundromat partners are publicly discoverable"
  on public.laundromat_partners for select to anon, authenticated
  using (status = 'approved');
create policy "Owners can edit pending laundromat applications"
  on public.laundromat_partners for update to authenticated
  using (private.is_laundromat_partner_owner(id) and status in ('pending','under_review'))
  with check (private.is_laundromat_partner_owner(id) and status in ('pending','under_review') and reviewed_by is null and reviewed_at is null);

drop policy if exists "Laundromat owners manage their own equipment" on public.laundromat_equipment;
create policy "Laundromat owners manage their own equipment"
  on public.laundromat_equipment for all to authenticated
  using (private.is_laundromat_partner_owner(partner_id) and exists (
    select 1 from public.laundromat_partners lp where lp.id = partner_id and lp.status = 'approved'
  ))
  with check (private.is_laundromat_partner_owner(partner_id) and exists (
    select 1 from public.laundromat_partners lp where lp.id = partner_id and lp.status = 'approved'
  ));

drop policy if exists "Partner owners review washer access requests" on public.washer_laundromat_access;
drop policy if exists "Partner owners can review washer access requests" on public.washer_laundromat_access;
create policy "Partner owners can review washer access requests"
  on public.washer_laundromat_access for select to authenticated
  using (private.is_laundromat_partner_owner(partner_id));
create policy "Partner owners review washer access requests"
  on public.washer_laundromat_access for update to authenticated
  using (private.is_laundromat_partner_owner(partner_id))
  with check (private.is_laundromat_partner_owner(partner_id) and status in ('approved','rejected','revoked'));

revoke select on public.laundromat_partners from anon, authenticated;
grant select (id,business_name,address,description,status) on public.laundromat_partners to anon, authenticated;
