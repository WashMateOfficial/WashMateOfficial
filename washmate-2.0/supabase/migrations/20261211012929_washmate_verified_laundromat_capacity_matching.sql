-- Only use partner machines when the laundromat's location has been verified
-- and is reasonably local to the washer's registered service base.
create or replace function private.provider_can_handle_order(p_provider_id uuid, p_order_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select case
    when auth.uid() is distinct from p_provider_id then false
    else exists (
      select 1 from public.orders o
      where o.id = p_order_id and (
        exists (
          select 1 from public.washer_equipment we
          where we.provider_id = p_provider_id and we.active = true
            and we.capacity_lbs >= coalesce(o.minimum_washer_capacity_lbs, 5)
            and (not o.requires_bedding_support or we.supports_bedding)
            and (not o.requires_comforter_support or we.supports_comforters)
        )
        or exists (
          select 1
          from public.washer_laundromat_access wa
          join public.laundromat_equipment le on le.partner_id = wa.partner_id
          join public.laundromat_partners lp on lp.id = wa.partner_id
          join public.provider_service_locations psl on psl.provider_id = p_provider_id and psl.active = true
          where wa.provider_id = p_provider_id and wa.status = 'approved'
            and lp.status = 'approved' and lp.latitude is not null and lp.longitude is not null
            and le.active = true
            and public.distance_miles(psl.latitude, psl.longitude, lp.latitude, lp.longitude) <= 30
            and le.capacity_lbs >= coalesce(o.minimum_washer_capacity_lbs, 5)
            and (not o.requires_bedding_support or le.supports_bedding)
            and (not o.requires_comforter_support or le.supports_comforters)
        )
      )
    )
  end;
$$;
revoke all on function private.provider_can_handle_order(uuid,uuid) from public,anon,authenticated;
grant execute on function private.provider_can_handle_order(uuid,uuid) to authenticated;
create index if not exists laundromat_partners_reviewed_by_idx on public.laundromat_partners(reviewed_by);
create index if not exists washer_laundromat_access_reviewed_by_idx on public.washer_laundromat_access(reviewed_by);
