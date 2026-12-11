-- Harden admin RPCs by running as the authenticated caller and relying on RLS.
-- The function bodies retain explicit admin-role checks; this avoids exposed
-- SECURITY DEFINER functions while preserving the admin review workflow.

grant select on public.laundromat_partners to authenticated;

drop policy if exists "Owners and approved laundromats are visible to signed-in users"
  on public.laundromat_partners;

create policy "Owners, approved laundromats, and admins are visible to signed-in users"
  on public.laundromat_partners
  for select
  to authenticated
  using (
    status = 'approved'
    or private.is_laundromat_partner_owner(id)
    or exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.role = 'admin'
    )
  );

create or replace function public.admin_list_laundromat_applications()
returns table(
  id uuid,
  business_name text,
  contact_name text,
  contact_email text,
  contact_phone text,
  address jsonb,
  latitude double precision,
  longitude double precision,
  description text,
  status text,
  review_notes text,
  created_at timestamptz
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  ) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;

  return query
  select lp.id, lp.business_name, lp.contact_name, lp.contact_email,
         lp.contact_phone, lp.address, lp.latitude, lp.longitude,
         lp.description, lp.status, lp.review_notes, lp.created_at
  from public.laundromat_partners lp
  order by
    case lp.status when 'pending' then 0 when 'under_review' then 1 else 2 end,
    lp.created_at asc;
end;
$function$;

create or replace function public.admin_review_laundromat_application(
  p_partner_id uuid,
  p_decision text,
  p_review_notes text default null,
  p_latitude double precision default null,
  p_longitude double precision default null
)
returns void
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  ) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;

  if p_decision not in ('approved', 'rejected') then
    raise exception 'Decision must be approved or rejected' using errcode = '22023';
  end if;

  if p_decision = 'approved' and (
    p_latitude is null or p_longitude is null
    or p_latitude < -90 or p_latitude > 90
    or p_longitude < -180 or p_longitude > 180
  ) then
    raise exception 'Verified latitude and longitude are required before approval' using errcode = '22023';
  end if;

  update public.laundromat_partners lp
  set status = p_decision,
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      review_notes = nullif(left(coalesce(p_review_notes, ''), 2000), ''),
      latitude = case when p_decision = 'approved' then p_latitude else lp.latitude end,
      longitude = case when p_decision = 'approved' then p_longitude else lp.longitude end,
      updated_at = now()
  where lp.id = p_partner_id
    and lp.status in ('pending', 'under_review');

  if not found then
    raise exception 'Application not found or no longer awaiting review' using errcode = 'P0002';
  end if;
end;
$function$;

-- Add covering indexes for foreign keys identified by the Supabase advisor.
create index if not exists order_events_actor_id_idx on public.order_events(actor_id);
create index if not exists orders_provider_service_id_idx on public.orders(provider_service_id);
create index if not exists payments_customer_id_idx on public.payments(customer_id);
create index if not exists payments_provider_id_idx on public.payments(provider_id);
create index if not exists provider_applications_reviewer_id_idx on public.provider_applications(reviewer_id);
create index if not exists reviews_customer_id_idx on public.reviews(customer_id);
