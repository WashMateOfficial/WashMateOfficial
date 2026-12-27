create or replace function public.wm_admin_review_customer_complaint(
 p_complaint_id uuid,p_admin_user_id uuid,p_status text,p_point_deduction integer,p_admin_notes text default null
) returns jsonb
language plpgsql
security invoker
set search_path=pg_catalog,public
as $$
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