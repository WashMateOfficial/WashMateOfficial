create table if not exists public.customer_complaints (
 id uuid primary key default gen_random_uuid(),
 order_id uuid not null references public.orders(id) on delete restrict,
 customer_id uuid not null references auth.users(id) on delete restrict,
 provider_id uuid not null references auth.users(id) on delete restrict,
 category text not null check (category in ('late_pickup','late_delivery','missing_items','damaged_items','cleanliness','quality_of_service','communication','pricing_or_payment','other')),
 description text not null check (char_length(trim(description)) between 10 and 4000),
 status text not null default 'open' check (status in ('open','in_review','upheld','dismissed')),
 admin_notes text,
 point_deduction integer not null default 0 check (point_deduction between 0 and 10),
 recorded_by uuid not null references auth.users(id) on delete restrict,
 reviewed_by uuid references auth.users(id) on delete restrict,
 reviewed_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists customer_complaints_provider_created_idx on public.customer_complaints(provider_id,created_at desc);
create index if not exists customer_complaints_order_idx on public.customer_complaints(order_id);
create table if not exists public.washer_point_ledger (
 id uuid primary key default gen_random_uuid(),
 provider_id uuid not null references auth.users(id) on delete restrict,
 complaint_id uuid not null unique references public.customer_complaints(id) on delete restrict,
 point_delta integer not null check (point_delta between -10 and 0),
 reason text not null,
 recorded_by uuid not null references auth.users(id) on delete restrict,
 created_at timestamptz not null default now()
);
create index if not exists washer_point_ledger_provider_created_idx on public.washer_point_ledger(provider_id,created_at desc);
alter table public.customer_complaints enable row level security;
alter table public.washer_point_ledger enable row level security;
revoke all on public.customer_complaints from public,anon,authenticated;
revoke all on public.washer_point_ledger from public,anon,authenticated;
grant all on public.customer_complaints to service_role;
grant all on public.washer_point_ledger to service_role;
create or replace function public.wm_admin_review_customer_complaint(p_complaint_id uuid,p_admin_user_id uuid,p_status text,p_point_deduction integer,p_admin_notes text default null)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,public as $
declare v_complaint public.customer_complaints%rowtype; v_role text;
begin
 select role into v_role from public.profiles where id=p_admin_user_id;
 if v_role is distinct from 'admin' then raise exception 'Administrator access required'; end if;
 if p_status not in ('in_review','upheld','dismissed') then raise exception 'Unsupported review status'; end if;
 if p_point_deduction < 0 or p_point_deduction > 10 then raise exception 'Deduction must be between 0 and 10'; end if;
 select * into v_complaint from public.customer_complaints where id=p_complaint_id for update;
 if not found then raise exception 'Complaint not found'; end if;
 if v_complaint.status in ('upheld','dismissed') then raise exception 'Complaint already has a final decision'; end if;
 if p_status='dismissed' and p_point_deduction<>0 then raise exception 'Dismissed complaints cannot deduct points'; end if;
 if p_status='upheld' and p_point_deduction>0 then
  insert into public.washer_point_ledger(provider_id,complaint_id,point_delta,reason,recorded_by)
  values(v_complaint.provider_id,v_complaint.id,-p_point_deduction,'Upheld customer complaint: '||v_complaint.category,p_admin_user_id);
 end if;
 update public.customer_complaints set status=p_status,
  point_deduction=case when p_status='upheld' then p_point_deduction else 0 end,
  admin_notes=nullif(left(trim(coalesce(p_admin_notes,'')),2000),''),
  reviewed_by=case when p_status in ('upheld','dismissed') then p_admin_user_id else reviewed_by end,
  reviewed_at=case when p_status in ('upheld','dismissed') then now() else reviewed_at end,
  updated_at=now() where id=p_complaint_id;
 return jsonb_build_object('ok',true,'status',p_status,'point_deduction',case when p_status='upheld' then p_point_deduction else 0 end);
end; $$;
revoke all on function public.wm_admin_review_customer_complaint(uuid,uuid,text,integer,text) from public,anon,authenticated;
grant execute on function public.wm_admin_review_customer_complaint(uuid,uuid,text,integer,text) to service_role;