-- WashMate washer application, screening authorization, and verified dispatch gate.
-- Background checks are paid by WashMate. No reports, SSNs, or ID documents are stored here.

create table public.washer_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles(id) on delete cascade,
  first_name text not null check (char_length(trim(first_name)) between 1 and 80),
  last_name text not null check (char_length(trim(last_name)) between 1 and 80),
  email text not null check (char_length(trim(email)) between 3 and 254),
  phone text not null check (char_length(trim(phone)) between 7 and 40),
  city text not null check (char_length(trim(city)) between 1 and 100),
  state text not null check (char_length(trim(state)) between 2 and 40),
  postal_code text not null check (postal_code ~ '^[0-9]{5}$'),
  availability text not null check (char_length(trim(availability)) between 2 and 80),
  equipment jsonb not null default '{}'::jsonb,
  experience text check (experience is null or char_length(experience) <= 3000),
  application_status text not null default 'submitted'
    check (application_status in ('submitted','under_review','approved','rejected')),
  screening_status text not null default 'authorization_required'
    check (screening_status in ('authorization_required','authorized','ordered','clear','review_required','adverse_action_pending','not_eligible','cancelled')),
  authorization_version text,
  authorized_name text,
  authorized_at timestamptz,
  authorization_revoked_at timestamptz,
  screening_vendor text,
  screening_reference text,
  screening_cost_cents integer check (screening_cost_cents is null or screening_cost_cents >= 0),
  screening_completed_at timestamptz,
  review_notes text,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint washer_screening_authorization_pair check (
    (authorized_at is null and authorization_version is null and authorized_name is null)
    or (authorized_at is not null and authorization_version is not null and authorized_name is not null)
  )
);

create index washer_applications_status_created_idx
  on public.washer_applications(application_status, screening_status, created_at desc);

alter table public.washer_applications enable row level security;
revoke all on public.washer_applications from public, anon, authenticated;
grant select on public.washer_applications to authenticated;
grant insert (user_id, first_name, last_name, email, phone, city, state, postal_code, availability, equipment, experience)
  on public.washer_applications to authenticated;

create policy "Washers can read their own application"
  on public.washer_applications for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Signed-in users can submit their own washer application"
  on public.washer_applications for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and application_status = 'submitted'
    and screening_status = 'authorization_required'
    and authorized_at is null
    and screening_vendor is null
    and screening_reference is null
    and screening_cost_cents is null
    and reviewed_by is null
    and reviewed_at is null
  );

create or replace function public.wm_authorize_washer_screening(p_signed_name text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then raise exception 'Sign in before authorizing screening'; end if;
  if nullif(trim(coalesce(p_signed_name,'')), '') is null then
    raise exception 'Enter your full legal name as your electronic signature';
  end if;

  update public.washer_applications a
  set screening_status = 'authorized',
      authorization_version = 'washmate_washer_screening_v1',
      authorized_name = trim(p_signed_name),
      authorized_at = now(),
      updated_at = now()
  where a.user_id = v_user_id
    and a.application_status in ('submitted','under_review')
    and a.screening_status = 'authorization_required'
    and a.authorized_at is null
    and lower(trim(p_signed_name)) = lower(trim(a.first_name || ' ' || a.last_name));

  if not found then
    raise exception 'Application not found, name does not match, or screening authorization is not available';
  end if;
  return true;
end;
$function$;

revoke all on function public.wm_authorize_washer_screening(text) from public, anon;
grant execute on function public.wm_authorize_washer_screening(text) to authenticated;

create or replace function public.wm_withdraw_washer_screening_authorization()
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then raise exception 'Sign in before withdrawing authorization'; end if;
  update public.washer_applications a
  set screening_status = 'cancelled',
      authorization_revoked_at = now(),
      updated_at = now()
  where a.user_id = v_user_id
    and a.screening_status = 'authorized'
    and a.authorized_at is not null
    and a.authorization_revoked_at is null;
  if not found then raise exception 'Authorization can only be withdrawn before a screening is ordered'; end if;
  return true;
end;
$function$;

revoke all on function public.wm_withdraw_washer_screening_authorization() from public, anon;
grant execute on function public.wm_withdraw_washer_screening_authorization() to authenticated;

create or replace function public.admin_list_washer_applications()
returns table (
  id uuid, user_id uuid, first_name text, last_name text, email text, phone text,
  city text, state text, postal_code text, availability text, equipment jsonb,
  experience text, application_status text, screening_status text,
  authorization_version text, authorized_name text, authorized_at timestamptz,
  authorization_revoked_at timestamptz, screening_vendor text, screening_reference text,
  screening_cost_cents integer, screening_completed_at timestamptz, review_notes text,
  created_at timestamptz, reviewed_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin') then
    raise exception 'WashMate administrator access required';
  end if;
  return query
  select a.id,a.user_id,a.first_name,a.last_name,a.email,a.phone,a.city,a.state,a.postal_code,
    a.availability,a.equipment,a.experience,a.application_status,a.screening_status,
    a.authorization_version,a.authorized_name,a.authorized_at,a.authorization_revoked_at,
    a.screening_vendor,a.screening_reference,a.screening_cost_cents,a.screening_completed_at,
    a.review_notes,a.created_at,a.reviewed_at
  from public.washer_applications a
  order by a.created_at desc;
end;
$function$;

revoke all on function public.admin_list_washer_applications() from public, anon;
grant execute on function public.admin_list_washer_applications() to authenticated;

create or replace function public.admin_update_washer_screening(
  p_application_id uuid,
  p_screening_status text,
  p_screening_vendor text default null,
  p_screening_reference text default null,
  p_screening_cost_cents integer default null,
  p_review_notes text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_app public.washer_applications%rowtype;
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin') then
    raise exception 'WashMate administrator access required';
  end if;
  if p_screening_status not in ('ordered','clear','review_required','adverse_action_pending','not_eligible','cancelled') then
    raise exception 'Unsupported screening status';
  end if;
  select * into v_app from public.washer_applications where id = p_application_id for update;
  if not found then raise exception 'Washer application not found'; end if;

  if p_screening_status = 'ordered' then
    if v_app.authorized_at is null or v_app.authorization_revoked_at is not null
       or v_app.screening_status <> 'authorized' then
      raise exception 'A current applicant authorization is required before ordering a screening';
    end if;
    if nullif(trim(coalesce(p_screening_vendor,'')), '') is null
       or nullif(trim(coalesce(p_screening_reference,'')), '') is null then
      raise exception 'Record the screening provider and its reference before marking ordered';
    end if;
  elsif p_screening_status in ('clear','review_required','adverse_action_pending','not_eligible') then
    if v_app.screening_status <> 'ordered' then
      raise exception 'A screening must be ordered before recording its result';
    end if;
  end if;

  update public.washer_applications
  set screening_status = p_screening_status,
      screening_vendor = coalesce(nullif(trim(p_screening_vendor),''),screening_vendor),
      screening_reference = coalesce(nullif(trim(p_screening_reference),''),screening_reference),
      screening_cost_cents = coalesce(p_screening_cost_cents,screening_cost_cents),
      screening_completed_at = case when p_screening_status in ('clear','review_required','adverse_action_pending','not_eligible') then now() else screening_completed_at end,
      application_status = case when p_screening_status = 'clear' then 'under_review' else application_status end,
      review_notes = coalesce(nullif(trim(p_review_notes),''),review_notes),
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      updated_at = now()
  where id = p_application_id;

  if p_screening_status <> 'clear' then
    update public.profiles set role = 'customer', updated_at = now()
    where id = v_app.user_id and role = 'provider';
    update public.washer_applications set application_status = 'under_review'
    where id = p_application_id and application_status = 'approved';
  end if;
  return true;
end;
$function$;

revoke all on function public.admin_update_washer_screening(uuid,text,text,text,integer,text) from public, anon;
grant execute on function public.admin_update_washer_screening(uuid,text,text,text,integer,text) to authenticated;

create or replace function public.admin_approve_washer_application(p_application_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid;
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin') then
    raise exception 'WashMate administrator access required';
  end if;
  select user_id into v_user_id
  from public.washer_applications
  where id = p_application_id
    and application_status in ('submitted','under_review')
    and screening_status = 'clear'
    and authorized_at is not null
    and authorization_revoked_at is null
    and screening_vendor is not null
    and screening_reference is not null
  for update;
  if v_user_id is null then
    raise exception 'Approval requires a current authorization and a recorded clear screening result';
  end if;

  update public.washer_applications
  set application_status = 'approved', reviewed_by = auth.uid(),
      reviewed_at = now(), updated_at = now()
  where id = p_application_id;
  update public.profiles set role = 'provider', updated_at = now() where id = v_user_id;
  return true;
end;
$function$;

revoke all on function public.admin_approve_washer_application(uuid) from public, anon;
grant execute on function public.admin_approve_washer_application(uuid) to authenticated;

create or replace function private.washer_is_verified(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select p_user_id is not null
    and p_user_id = auth.uid()
    and exists (
      select 1
      from public.profiles p
      join public.washer_applications a on a.user_id = p.id
      where p.id = p_user_id
        and p.role = 'provider'
        and a.application_status = 'approved'
        and a.screening_status = 'clear'
        and a.authorized_at is not null
        and a.authorization_revoked_at is null
    );
$function$;

revoke all on function private.washer_is_verified(uuid) from public, anon;
grant execute on function private.washer_is_verified(uuid) to authenticated;

create or replace function private.enforce_washer_verification_on_order_claim()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.provider_id is distinct from old.provider_id
     and new.provider_id is not null
     and new.status = 'pickup_scheduled'
     and not private.washer_is_verified(new.provider_id) then
    raise exception 'Washer verification and screening approval are required before claiming orders';
  end if;
  return new;
end;
$function$;

revoke all on function private.enforce_washer_verification_on_order_claim() from public, anon, authenticated;
drop trigger if exists enforce_washer_verification_on_order_claim on public.orders;
create trigger enforce_washer_verification_on_order_claim
before update of provider_id, status on public.orders
for each row execute function private.enforce_washer_verification_on_order_claim();

create policy "Verified washer screening required for unclaimed order reads"
  on public.orders as restrictive for select to authenticated
  using (
    customer_id = (select auth.uid())
    or provider_id = (select auth.uid())
    or not private.provider_can_access_unclaimed_order((select auth.uid()), id)
    or private.washer_is_verified((select auth.uid()))
  );
