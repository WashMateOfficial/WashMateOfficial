create or replace function public.wm_submit_washer_contractor_paperwork()
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  update public.washer_applications
  set contractor_paperwork_status='submitted', contractor_paperwork_completed_at=null, updated_at=now()
  where user_id=auth.uid()
    and screening_status='clear'
    and training_video_completed_at is not null
    and training_quiz_passed_at is not null
    and stripe_connect_status='ready'
    and stripe_connect_payouts_enabled=true;
  if not found then
    raise exception 'Complete training and finish Stripe identity and payout onboarding before submitting tax paperwork for review';
  end if;
  return true;
end
$function$;

create or replace function public.admin_approve_washer_application(p_application_id uuid)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare v_user_id uuid;
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then
    raise exception 'WashMate administrator access required';
  end if;
  select user_id into v_user_id
  from public.washer_applications
  where id=p_application_id
    and application_status in ('submitted','under_review')
    and screening_status='clear'
    and authorized_at is not null
    and authorization_revoked_at is null
    and screening_vendor is not null
    and screening_reference is not null
    and onboarding_started_at is not null
    and onboarding_due_at is not null
    and training_video_completed_at is not null
    and training_quiz_passed_at is not null
    and contractor_paperwork_status='verified'
    and contractor_paperwork_completed_at is not null
    and stripe_connected_account_id is not null
    and stripe_connect_status='ready'
    and stripe_connect_details_submitted=true
    and stripe_connect_payouts_enabled=true
  for update;
  if v_user_id is null then
    raise exception 'Approval requires clear screening, completed training, passed quiz, verified tax paperwork, and a ready Stripe payout account';
  end if;
  update public.washer_applications
    set application_status='approved', reviewed_by=auth.uid(), reviewed_at=now(), updated_at=now()
    where id=p_application_id;
  update public.profiles set role='provider', updated_at=now() where id=v_user_id;
  return true;
end
$function$;

drop function if exists public.admin_list_washer_applications();
create function public.admin_list_washer_applications()
returns table(
  id uuid, user_id uuid, first_name text, last_name text, email text, phone text,
  city text, state text, postal_code text, availability text, equipment jsonb, experience text,
  application_status text, screening_status text, authorization_version text, authorized_name text,
  authorized_at timestamptz, authorization_revoked_at timestamptz, screening_vendor text,
  screening_reference text, screening_cost_cents integer, screening_completed_at timestamptz,
  review_notes text, created_at timestamptz, reviewed_at timestamptz, onboarding_started_at timestamptz,
  onboarding_due_at timestamptz, training_video_completed_at timestamptz, training_quiz_attempts integer,
  training_quiz_passed_at timestamptz, training_quiz_locked_until timestamptz,
  contractor_paperwork_status text, contractor_paperwork_completed_at timestamptz,
  stripe_connected_account_id text, stripe_connect_status text,
  stripe_connect_details_submitted boolean, stripe_connect_payouts_enabled boolean,
  stripe_connect_synced_at timestamptz
)
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then
    raise exception 'WashMate administrator access required';
  end if;
  return query
  select a.id,a.user_id,a.first_name,a.last_name,a.email,a.phone,a.city,a.state,a.postal_code,
    a.availability,a.equipment,a.experience,a.application_status,a.screening_status,a.authorization_version,
    a.authorized_name,a.authorized_at,a.authorization_revoked_at,a.screening_vendor,a.screening_reference,
    a.screening_cost_cents,a.screening_completed_at,a.review_notes,a.created_at,a.reviewed_at,
    a.onboarding_started_at,a.onboarding_due_at,a.training_video_completed_at,a.training_quiz_attempts,
    a.training_quiz_passed_at,a.training_quiz_locked_until,a.contractor_paperwork_status,
    a.contractor_paperwork_completed_at,a.stripe_connected_account_id,a.stripe_connect_status,
    a.stripe_connect_details_submitted,a.stripe_connect_payouts_enabled,a.stripe_connect_synced_at
  from public.washer_applications a order by a.created_at desc;
end
$function$;

revoke all on function public.admin_list_washer_applications() from public, anon;
grant execute on function public.admin_list_washer_applications() to authenticated;
revoke all on function public.wm_submit_washer_contractor_paperwork() from public, anon;
grant execute on function public.wm_submit_washer_contractor_paperwork() to authenticated;
revoke all on function public.admin_approve_washer_application(uuid) from public, anon;
grant execute on function public.admin_approve_washer_application(uuid) to authenticated;
