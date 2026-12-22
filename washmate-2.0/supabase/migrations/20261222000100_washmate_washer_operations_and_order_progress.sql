-- WashMate washer operations foundation: application alignment, workload enforcement,
-- secure verification metadata, and customer-visible order progress.
-- This migration is additive; it does not approve any existing washer or enable live payments.

-- Reconcile staging databases that predate the washer-verification migration.
create table if not exists public.washer_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles(id) on delete cascade,
  first_name text not null,
  last_name text not null,
  email text not null,
  phone text not null,
  city text not null,
  state text not null,
  postal_code text not null,
  availability text not null,
  equipment jsonb not null default '{}'::jsonb,
  experience text,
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
    (authorized_at is null and authorization_version is null and authorized_name is null) or
    (authorized_at is not null and authorization_version is not null and authorized_name is not null)
  )
);
alter table public.washer_applications enable row level security;
revoke all on public.washer_applications from public, anon, authenticated;
grant all on public.washer_applications to service_role;

create table if not exists public.washer_daily_workload_overrides (
  provider_id uuid not null references public.profiles(id) on delete cascade,
  pickup_date date not null,
  daily_limit_lbs integer not null check (daily_limit_lbs between 121 and 200),
  reason text not null check (char_length(trim(reason)) between 10 and 1000),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  primary key (provider_id, pickup_date)
);
alter table public.washer_daily_workload_overrides enable row level security;
revoke all on public.washer_daily_workload_overrides from public, anon, authenticated;
grant all on public.washer_daily_workload_overrides to service_role;

alter table public.washer_applications
  add column if not exists training_version text,
  add column if not exists training_completed_at timestamptz,
  add column if not exists quiz_score integer,
  add column if not exists quiz_attempts integer not null default 0,
  add column if not exists quiz_passed_at timestamptz,
  add column if not exists business_disclosure_version text,
  add column if not exists business_disclosure_accepted_at timestamptz,
  add column if not exists business_disclosure_accepted_name text,
  add column if not exists driver_license_object_path text,
  add column if not exists driver_license_uploaded_at timestamptz,
  add column if not exists machine_photo_object_path text,
  add column if not exists uses_partner_laundromat boolean not null default false,
  add column if not exists partner_laundromat_id uuid references public.laundromat_partners(id) on delete set null,
  add column if not exists provisional_clearance_until timestamptz,
  add column if not exists provisional_clearance_reason text,
  add column if not exists provisional_clearance_approved_by uuid references public.profiles(id) on delete set null,
  add column if not exists provisional_clearance_approved_at timestamptz,
  add column if not exists provisional_identity_reviewed_at timestamptz,
  add column if not exists provisional_identity_reviewed_by uuid references public.profiles(id) on delete set null;

alter table public.washer_equipment
  add column if not exists photo_object_path text;

alter table public.orders
  add column if not exists delivery_window_start timestamptz,
  add column if not exists delivery_window_end timestamptz,
  add column if not exists delivered_at timestamptz;
do $ begin
  if not exists (select 1 from pg_constraint where conname = 'orders_delivery_window_pair_check') then
    alter table public.orders add constraint orders_delivery_window_pair_check check (
    (delivery_window_start is null and delivery_window_end is null) or
    (delivery_window_start is not null and delivery_window_end = delivery_window_start + interval '1 hour')
    );
  end if;
end $;

alter table public.customer_notifications
  add column if not exists delivery_window_start timestamptz,
  add column if not exists delivery_window_end timestamptz;

-- Private bucket. Application code uploads through authenticated server routes;
-- browser/mobile roles receive no direct object access.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values (
  'washer-verification-documents',
  'washer-verification-documents',
  false,
  8388608,
  array['image/jpeg','image/png','application/pdf']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 8388608,
  allowed_mime_types = array['image/jpeg','image/png','application/pdf'];

-- The legacy interest form writes provider_applications, while the checkout
-- reservation function reads washer_applications. Reconcile existing rows
-- without changing approval or screening status.
insert into public.washer_applications (
  user_id, first_name, last_name, email, phone, city, state, postal_code,
  availability, equipment, experience, application_status, screening_status
)
select
  pa.user_id,
  coalesce(nullif(split_part(trim(pa.contact_name), ' ', 1), ''), 'Applicant'),
  coalesce(nullif(trim(substr(trim(pa.contact_name), length(split_part(trim(pa.contact_name), ' ', 1)) + 1)), ''), 'Pending'),
  coalesce(nullif(trim(pa.contact_email), ''), 'unknown+' || pa.user_id::text || '@invalid.local'),
  coalesce(nullif(trim(pa.contact_phone), ''), 'Not provided'),
  coalesce(nullif((case when pa.description ~ '^\\s*\\{' then pa.description::jsonb else '{}'::jsonb end #>> '{service_area,city}'), ''), 'Not provided'),
  coalesce(nullif((case when pa.description ~ '^\\s*\\{' then pa.description::jsonb else '{}'::jsonb end #>> '{service_area,state}'), ''), 'MO'),
  coalesce(nullif((case when pa.description ~ '^\\s*\\{' then pa.description::jsonb else '{}'::jsonb end #>> '{service_area,zip}'), ''), '00000'),
  coalesce(nullif((case when pa.description ~ '^\\s*\\{' then pa.description::jsonb else '{}'::jsonb end ->> 'availability'), ''), 'Flexible / varies'),
  coalesce((case when pa.description ~ '^\\s*\\{' then pa.description::jsonb else '{}'::jsonb end -> 'equipment'), '{}'::jsonb),
  nullif((case when pa.description ~ '^\\s*\\{' then pa.description::jsonb else '{}'::jsonb end ->> 'experience'), ''),
  case when pa.status = 'rejected' then 'rejected' else 'submitted' end,
  'authorization_required'
from public.provider_applications pa
where not exists (
  select 1 from public.washer_applications wa where wa.user_id = pa.user_id
)
on conflict (user_id) do nothing;

-- Temporary founding-washer pilot exception. This never changes the screening
-- result to "clear"; it records a separate, time-limited admin decision.
alter table public.washer_applications
  drop constraint if exists washer_provisional_clearance_pair_check;
alter table public.washer_applications
  add constraint washer_provisional_clearance_pair_check check (
    (provisional_clearance_until is null and provisional_clearance_reason is null
      and provisional_clearance_approved_by is null and provisional_clearance_approved_at is null
      and provisional_identity_reviewed_at is null and provisional_identity_reviewed_by is null)
    or
    (provisional_clearance_until is not null and provisional_clearance_reason is not null
      and provisional_clearance_approved_by is not null and provisional_clearance_approved_at is not null
      and provisional_identity_reviewed_at is not null and provisional_identity_reviewed_by is not null)
  );

-- Default new washer accounts to offline until they finish verification and
-- deliberately turn availability on.
alter table public.provider_service_locations
  add column if not exists is_online boolean not null default false;
alter table public.provider_service_locations
  alter column is_online set default false;

-- Enforce the previously agreed 120 lb standard daily workload and 200 lb
-- absolute ceiling for every assignment path (checkout reservation, claim, or admin).
-- A dated admin override may raise the limit, but never above 200 lb.
create or replace function private.enforce_washer_daily_workload()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pickup_date date;
  v_limit integer := 120;
  v_override integer;
  v_existing_weight numeric := 0;
begin
  if new.provider_id is null
     or new.provider_id is not distinct from old.provider_id
     or new.status in ('cancelled','refunded') then
    return new;
  end if;

  if new.estimated_weight_lbs is null or new.estimated_weight_lbs <= 0 then
    raise exception 'A verified estimated load weight is required before assigning this order';
  end if;

  v_pickup_date := coalesce(
    (new.requested_pickup_window_start at time zone 'America/Chicago')::date,
    (new.pickup_scheduled_at at time zone 'America/Chicago')::date,
    (now() at time zone 'America/Chicago')::date
  );

  select daily_limit_lbs into v_override
  from public.washer_daily_workload_overrides
  where provider_id = new.provider_id and pickup_date = v_pickup_date;

  if v_override is not null then
    if v_override < 120 or v_override > 200 then
      raise exception 'Washer workload override must be between 120 and 200 lb';
    end if;
    v_limit := v_override;
  end if;

  select coalesce(sum(o.estimated_weight_lbs), 0)
    into v_existing_weight
  from public.orders o
  where o.provider_id = new.provider_id
    and o.id <> new.id
    and o.status not in ('cancelled','refunded')
    and coalesce(
      (o.requested_pickup_window_start at time zone 'America/Chicago')::date,
      (o.pickup_scheduled_at at time zone 'America/Chicago')::date,
      (o.created_at at time zone 'America/Chicago')::date
    ) = v_pickup_date;

  if v_existing_weight + new.estimated_weight_lbs > v_limit
     or v_existing_weight + new.estimated_weight_lbs > 200 then
    raise exception 'This assignment exceeds the washer daily capacity limit (% lb available limit). Current assigned load: % lb; new load: % lb.',
      v_limit, v_existing_weight, new.estimated_weight_lbs;
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_washer_daily_workload() from public, anon, authenticated;
drop trigger if exists enforce_washer_daily_workload_before_assignment on public.orders;
create trigger enforce_washer_daily_workload_before_assignment
before insert or update of provider_id, status on public.orders
for each row execute function private.enforce_washer_daily_workload();

-- A single status transition now creates the customer notification and carries
-- the promised one-hour delivery window when a washer marks an order in route.
drop trigger if exists notify_customer_on_order_picked_up on public.orders;
drop trigger if exists notify_customer_order_progress on public.orders;

create or replace function private.notify_customer_order_progress()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_title text;
  v_message text;
begin
  if old.status is not distinct from new.status then return new; end if;

  case new.status
    when 'picked_up' then
      v_title := 'Your laundry has been picked up';
      v_message := 'Your WashMate washer has picked up your order.';
    when 'processing' then
      v_title := 'Your laundry is being washed';
      v_message := 'Your washer has started washing and folding your order.';
    when 'ready' then
      v_title := 'Your laundry is ready';
      v_message := 'Your order is clean, folded, and being prepared for return.';
    when 'out_for_delivery' then
      v_title := 'Your WashMate order is on the way';
      v_message := 'Your washer is in route. Your estimated drop-off window is ' ||
        to_char(new.delivery_window_start at time zone 'America/Chicago', 'Mon FMDD, FMHH12:MI AM') ||
        ' – ' ||
        to_char(new.delivery_window_end at time zone 'America/Chicago', 'FMHH12:MI AM') || ' Central.';
    when 'delivered' then
      v_title := 'Your laundry has been delivered';
      v_message := 'Your WashMate order has been marked delivered. Thank you for choosing WashMate.';
    else
      return new;
  end case;

  insert into public.customer_notifications (
    customer_id, order_id, notification_type, title, message,
    delivery_window_start, delivery_window_end
  ) values (
    new.customer_id, new.id, 'order_' || new.status, v_title, v_message,
    new.delivery_window_start, new.delivery_window_end
  );
  return new;
end;
$$;

revoke all on function private.notify_customer_order_progress() from public, anon, authenticated;
create trigger notify_customer_order_progress
after update of status on public.orders
for each row execute function private.notify_customer_order_progress();

-- Provider-only, sequential order progress actions. Customer notifications and
-- order_events are generated by database triggers, not trusted to the client.
create or replace function private.wm_advance_order_progress(
  p_order_id uuid,
  p_expected_status text,
  p_next_status text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_provider_id uuid := auth.uid();
  v_updated integer;
begin
  if v_provider_id is null or not exists (
    select 1 from public.profiles p where p.id = v_provider_id and p.role = 'provider'
  ) then
    raise exception 'Only the assigned washer can update this order';
  end if;

  if not (
    (p_expected_status = 'picked_up' and p_next_status = 'processing') or
    (p_expected_status = 'processing' and p_next_status = 'ready') or
    (p_expected_status = 'ready' and p_next_status = 'out_for_delivery') or
    (p_expected_status = 'out_for_delivery' and p_next_status = 'delivered')
  ) then
    raise exception 'This order progress transition is not allowed';
  end if;

  update public.orders
  set status = p_next_status,
      delivery_window_start = case when p_next_status = 'out_for_delivery' then now() else delivery_window_start end,
      delivery_window_end = case when p_next_status = 'out_for_delivery' then now() + interval '1 hour' else delivery_window_end end,
      delivery_scheduled_at = case when p_next_status = 'out_for_delivery' then now() + interval '30 minutes' else delivery_scheduled_at end,
      delivered_at = case when p_next_status = 'delivered' then now() else delivered_at end,
      updated_at = now()
  where id = p_order_id
    and provider_id = v_provider_id
    and status = p_expected_status;

  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception 'This order is not at the expected stage or is not assigned to you';
  end if;
  return true;
end;
$$;

revoke all on function private.wm_advance_order_progress(uuid,text,text) from public, anon, authenticated;
grant execute on function private.wm_advance_order_progress(uuid,text,text) to authenticated;

create or replace function public.wm_mark_order_processing(p_order_id uuid)
returns boolean language sql set search_path = ''
as $$ select private.wm_advance_order_progress(p_order_id, 'picked_up', 'processing'); $$;
create or replace function public.wm_mark_order_ready(p_order_id uuid)
returns boolean language sql set search_path = ''
as $$ select private.wm_advance_order_progress(p_order_id, 'processing', 'ready'); $$;
create or replace function public.wm_mark_order_out_for_delivery(p_order_id uuid)
returns boolean language sql set search_path = ''
as $$ select private.wm_advance_order_progress(p_order_id, 'ready', 'out_for_delivery'); $$;
create or replace function public.wm_mark_order_delivered(p_order_id uuid)
returns boolean language sql set search_path = ''
as $$ select private.wm_advance_order_progress(p_order_id, 'out_for_delivery', 'delivered'); $$;

revoke all on function public.wm_mark_order_processing(uuid) from public, anon;
revoke all on function public.wm_mark_order_ready(uuid) from public, anon;
revoke all on function public.wm_mark_order_out_for_delivery(uuid) from public, anon;
revoke all on function public.wm_mark_order_delivered(uuid) from public, anon;
grant execute on function public.wm_mark_order_processing(uuid) to authenticated;
grant execute on function public.wm_mark_order_ready(uuid) to authenticated;
grant execute on function public.wm_mark_order_out_for_delivery(uuid) to authenticated;
grant execute on function public.wm_mark_order_delivered(uuid) to authenticated;
