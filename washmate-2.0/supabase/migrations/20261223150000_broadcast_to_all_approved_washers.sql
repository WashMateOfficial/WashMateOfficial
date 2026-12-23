-- Broadcast every new unpaid order to every fully approved washer.
-- Online status and service ZIP/radius are deliberately NOT part of recipient selection.
-- Full pickup address remains on orders and is not copied into the broadcast table.
-- These nullable/defaulted fields align staging's older orders table with the
-- current checkout RPC and existing app contract before the trigger references them.
alter table public.orders
  add column if not exists service_type text,
  add column if not exists estimated_weight_lbs numeric,
  add column if not exists estimated_bag_count integer,
  add column if not exists distance_fee_cents integer not null default 0,
  add column if not exists booking_details jsonb not null default '{}'::jsonb;

create table if not exists public.washer_order_broadcasts (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  washer_id uuid not null references public.profiles(id) on delete cascade,
  washer_email text not null,
  pickup_zip text,
  service_type text,
  estimated_weight_lbs numeric,
  estimated_bag_count integer,
  requested_pickup_window_start timestamptz,
  requested_pickup_window_end timestamptz,
  email_status text not null default 'pending'
    check (email_status in ('pending','sent','failed','skipped')),
  push_status text not null default 'pending'
    check (push_status in ('pending','sent','failed','skipped')),
  email_attempts integer not null default 0,
  push_attempts integer not null default 0,
  last_error text,
  sent_at timestamptz,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(order_id, washer_id)
);

create index if not exists washer_order_broadcasts_washer_created_idx
  on public.washer_order_broadcasts(washer_id, created_at desc);
create index if not exists washer_order_broadcasts_pending_idx
  on public.washer_order_broadcasts(email_status, push_status, created_at)
  where email_status in ('pending','failed') or push_status in ('pending','failed');

alter table public.washer_order_broadcasts enable row level security;
drop policy if exists "Washers can read their own order broadcasts" on public.washer_order_broadcasts;
create policy "Washers can read their own order broadcasts"
  on public.washer_order_broadcasts for select to authenticated
  using (washer_id = auth.uid());
revoke all on public.washer_order_broadcasts from anon;
grant select on public.washer_order_broadcasts to authenticated;
grant select, insert, update, delete on public.washer_order_broadcasts to service_role;

create table if not exists public.washer_push_tokens (
  id uuid primary key default gen_random_uuid(),
  washer_id uuid not null references public.profiles(id) on delete cascade,
  expo_push_token text not null unique,
  device_label text,
  enabled boolean not null default true,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists washer_push_tokens_washer_enabled_idx
  on public.washer_push_tokens(washer_id) where enabled = true;
alter table public.washer_push_tokens enable row level security;
drop policy if exists "Washers manage their own push tokens" on public.washer_push_tokens;
create policy "Washers manage their own push tokens"
  on public.washer_push_tokens for all to authenticated
  using (washer_id = auth.uid())
  with check (washer_id = auth.uid());
grant select, insert, update, delete on public.washer_push_tokens to authenticated;
grant select, insert, update, delete on public.washer_push_tokens to service_role;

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
    join public.provider_applications pa
      on pa.user_id = p.id and pa.status = 'approved'
    join public.washer_applications wa
      on wa.user_id = p.id and wa.application_status = 'approved'
    join public.square_seller_connections sq
      on sq.provider_id = p.id and sq.connection_status = 'active'
    where p.id = p_washer_id
      and p.role = 'provider'
      and (
        (wa.screening_status = 'clear' and wa.authorized_at is not null
          and wa.authorization_revoked_at is null)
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

create or replace function private.wm_broadcast_new_order_to_washers()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> 'pending_payment' or new.provider_id is not null then
    return new;
  end if;

  insert into public.washer_order_broadcasts (
    order_id, washer_id, washer_email, pickup_zip, service_type,
    estimated_weight_lbs, estimated_bag_count,
    requested_pickup_window_start, requested_pickup_window_end
  )
  select
    new.id, wa.user_id, wa.email,
    nullif(new.pickup_address->>'zip',''),
    new.service_type, new.estimated_weight_lbs, new.estimated_bag_count,
    new.requested_pickup_window_start, new.requested_pickup_window_end
  from public.washer_applications wa
  where private.wm_is_fully_approved_washer(wa.user_id)
    and nullif(trim(wa.email),'') is not null
  on conflict (order_id, washer_id) do nothing;

  return new;
end;
$$;
revoke all on function private.wm_broadcast_new_order_to_washers() from public, anon, authenticated;

drop trigger if exists wm_broadcast_new_order_to_washers on public.orders;
create trigger wm_broadcast_new_order_to_washers
  after update of requested_pickup_window_start, requested_pickup_window_end on public.orders
  for each row execute function private.wm_broadcast_new_order_to_washers();

create or replace function private.wm_close_order_broadcasts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.provider_id is not null or new.status <> 'pending_payment' then
    update public.washer_order_broadcasts
      set claimed_at = coalesce(claimed_at, now()), updated_at = now()
    where order_id = new.id;
  end if;
  return new;
end;
$$;
revoke all on function private.wm_close_order_broadcasts() from public, anon, authenticated;

drop trigger if exists wm_close_order_broadcasts on public.orders;
create trigger wm_close_order_broadcasts
  after update of provider_id, status on public.orders
  for each row execute function private.wm_close_order_broadcasts();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'washer_order_broadcasts'
    ) then
    alter publication supabase_realtime add table public.washer_order_broadcasts;
  end if;
end;
$$;

create or replace function public.wm_claim_broadcast_order(p_order_id uuid)
returns table(order_id uuid, order_number bigint, washer_id uuid, customer_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_washer_id uuid := auth.uid();
  v_order public.orders%rowtype;
  v_payment_id uuid;
  v_payment_updated integer;
begin
  if v_washer_id is null or not private.wm_is_fully_approved_washer(v_washer_id) then
    raise exception 'Only fully approved washers with an active Square connection can claim orders';
  end if;
  if not exists (
    select 1 from public.washer_order_broadcasts b
    where b.order_id = p_order_id and b.washer_id = v_washer_id
  ) then
    raise exception 'This order was not broadcast to your washer account';
  end if;

  -- Atomic first-successful-claim gate. Competing requests serialize on this row.
  update public.orders o
    set provider_id = v_washer_id,
        provider_assigned_at = now(),
        updated_at = now(),
        booking_details = coalesce(o.booking_details, '{}'::jsonb)
          || jsonb_build_object('fulfillment_mode','washer_claim_broadcast',
                                'assignment_status','washer_claimed',
                                'claimed_at',now())
  where o.id = p_order_id
    and o.status = 'pending_payment'
    and o.provider_id is null
    and coalesce(o.booking_details->>'fulfillment_mode','admin_assigned')
      in ('admin_assigned','washer_claim_broadcast')
  returning o.* into v_order;

  if not found then
    raise exception 'This order has already been claimed or is no longer available';
  end if;

  update public.payments p
    set provider_id = v_washer_id, updated_at = now()
  where p.order_id = p_order_id
    and p.status = 'pending'
    and p.payment_provider = 'square'
    and p.provider_id is null;
  get diagnostics v_payment_updated = row_count;
  if v_payment_updated <> 1 then
    raise exception 'The Square payment reservation is not ready; the order claim was rolled back';
  end if;

  update public.pickup_window_holds h
    set expires_at = now() + interval '30 minutes', updated_at = now()
  where h.order_id = p_order_id and h.status = 'held'
    and h.expires_at > now();

  if not found then
    raise exception 'The pickup reservation expired; the order claim was rolled back';
  end if;

  insert into public.order_events(order_id, actor_id, event_type, from_status, to_status, message, metadata)
  values (
    p_order_id, v_washer_id, 'washer_claimed_broadcast_order',
    'pending_payment', 'pending_payment',
    'Washer claimed an order from the all-approved-washers broadcast.',
    jsonb_build_object('dispatch_mode','broadcast_first_claim_wins')
  );

  update public.washer_order_broadcasts
    set claimed_at = now(), updated_at = now()
  where order_id = p_order_id;

  return query select v_order.id, v_order.order_number, v_washer_id, v_order.customer_id;
end;
$$;
revoke all on function public.wm_claim_broadcast_order(uuid) from public, anon;
grant execute on function public.wm_claim_broadcast_order(uuid) to authenticated;

comment on table public.washer_order_broadcasts is
  'One durable notification record per approved washer and order. No online or service-area filter; never stores full pickup address.';
comment on function public.wm_claim_broadcast_order(uuid) is
  'Atomic first-claim-wins assignment for an order broadcast to all fully approved washers. Square payment remains pending until customer checkout.';
