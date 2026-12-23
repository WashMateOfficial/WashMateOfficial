-- Preserve the existing active-service readiness gate while removing all location filters.
create or replace function private.wm_is_fully_approved_washer(p_washer_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join public.provider_applications pa on pa.user_id = p.id and pa.status = 'approved'
    join public.washer_applications wa on wa.user_id = p.id and wa.application_status = 'approved'
    join public.square_seller_connections sq on sq.provider_id = p.id and sq.connection_status = 'active'
    where p.id = p_washer_id
      and p.role = 'provider'
      and exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.active = true)
      and (
        (wa.screening_status = 'clear' and wa.authorized_at is not null and wa.authorization_revoked_at is null)
        or
        (wa.provisional_clearance_until > now()
          and wa.provisional_clearance_approved_by is not null
          and wa.provisional_identity_reviewed_at is not null
          and wa.provisional_identity_reviewed_by is not null)
      )
      and wa.training_completed_at is not null
      and wa.quiz_passed_at is not null
      and coalesce(wa.quiz_score, 0) >= 80
      and wa.driver_license_object_path is not null
      and (
        (wa.uses_partner_laundromat = false and wa.machine_photo_object_path is not null)
        or
        (wa.uses_partner_laundromat = true and wa.partner_laundromat_id is not null
          and exists (
            select 1 from public.washer_laundromat_access wla
            where wla.provider_id = p.id
              and wla.partner_id = wa.partner_laundromat_id
              and wla.status = 'approved'
          ))
      )
  );
$$;
revoke all on function private.wm_is_fully_approved_washer(uuid) from public, anon, authenticated;
