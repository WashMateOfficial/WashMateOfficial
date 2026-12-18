-- Owner-operated launch: orders and payments may exist before any washer is assigned.
-- Applied only to the WashMate staging project.
alter table public.orders alter column provider_service_id drop not null;
alter table public.payments alter column provider_id drop not null;
alter table public.payments alter column payment_provider set default 'square';

create or replace function public.wm_create_checkout_order(
  p_customer_id uuid,
  p_service_type text,
  p_bag_count integer,
  p_bag_fill text,
  p_contact jsonb,
  p_pickup_address jsonb,
  p_estimated_latitude double precision default null,
  p_estimated_longitude double precision default null,
  p_pickup_notes text default null,
  p_laundry_notes text default null,
  p_includes_bedding boolean default false,
  p_includes_comforter boolean default false
)
returns table(order_id uuid, payment_id uuid, order_number bigint, amount_cents integer, estimated_weight_lbs numeric)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_customer_id uuid := p_customer_id;
  v_pounds_per_bag numeric;
  v_weight numeric;
  v_laundry_cents integer;
  v_distance_cents integer := 799;
  v_total_cents integer;
  v_order_id uuid;
  v_payment_id uuid;
  v_order_number bigint;
  v_load_category text;
  v_state text := upper(coalesce(p_pickup_address->>'stateCode',''));
  v_county text := replace(lower(trim(coalesce(p_pickup_address->>'county',''))),' county','');
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Trusted server role required'; end if;
  if v_customer_id is null then raise exception 'Customer id required'; end if;
  if p_service_type not in ('wash-fold','mixed') then raise exception 'This service requires a custom quote and cannot be checked out yet'; end if;
  if p_bag_count is null or p_bag_count < 1 or p_bag_count > 20 then raise exception 'Bag count must be between 1 and 20'; end if;
  if p_bag_fill not in ('light','typical','heavy') then raise exception 'Invalid bag fill selection'; end if;
  if coalesce(trim(p_contact->>'firstName'),'')='' or coalesce(trim(p_contact->>'lastName'),'')='' or coalesce(trim(p_contact->>'email'),'')='' or coalesce(trim(p_contact->>'phone'),'')='' then raise exception 'Customer contact details are required'; end if;
  if coalesce(trim(p_pickup_address->>'address'),'')='' or coalesce(trim(p_pickup_address->>'city'),'')='' or coalesce(trim(p_pickup_address->>'state'),'')='' or coalesce(trim(p_pickup_address->>'zip'),'')='' then raise exception 'Complete pickup address is required'; end if;
  if not ((v_state='MO' and v_county=any(array['bates','caldwell','cass','clay','clinton','jackson','lafayette','platte','ray'])) or (v_state='KS' and v_county=any(array['johnson','leavenworth','linn','miami','wyandotte']))) then
    raise exception 'Please select a verified address suggestion inside WashMate’s 14-county Kansas City service area';
  end if;
  v_pounds_per_bag := case p_bag_fill when 'light' then 11 when 'typical' then 13.5 when 'heavy' then 15.5 end;
  v_weight := p_bag_count * v_pounds_per_bag;
  v_laundry_cents := greatest(2500, round(v_weight * 189)::integer);
  v_total_cents := v_laundry_cents + v_distance_cents;
  v_load_category := case when p_includes_comforter then 'comforter' when p_includes_bedding then 'bedding' else 'standard' end;

  insert into public.orders(
    customer_id,status,pickup_address,delivery_address,customer_notes,
    subtotal_cents,tax_cents,platform_fee_cents,total_cents,currency,
    pickup_latitude,pickup_longitude,load_category,requires_bedding_support,
    requires_comforter_support,service_type,estimated_weight_lbs,
    estimated_bag_count,distance_fee_cents,booking_details,
    commission_rate_bps,commission_cents,washer_share_cents
  )
  values(
    v_customer_id,'pending_payment',p_pickup_address,p_pickup_address,
    nullif(trim(concat_ws(E'\\n',p_pickup_notes,p_laundry_notes)),''),
    v_laundry_cents,0,0,v_total_cents,'usd',p_estimated_latitude,
    p_estimated_longitude,v_load_category,coalesce(p_includes_bedding,false),
    coalesce(p_includes_comforter,false),p_service_type,v_weight,p_bag_count,
    v_distance_cents,jsonb_build_object(
      'contact',p_contact,'bag_fill',p_bag_fill,
      'fulfillment_mode','owner_operated',
      'pricing_version','washfold_1_89lb_min25_distance_7_99_v1',
      'tax_status','tax_configuration_pending_review'
    ),
    0,0,0
  )
  returning id,orders.order_number into v_order_id,v_order_number;

  insert into public.payments(
    order_id,customer_id,provider_id,amount_cents,currency,status,
    platform_fee_cents,payment_provider,square_application_fee_cents
  )
  values(v_order_id,v_customer_id,null,v_total_cents,'usd','pending',0,'square',0)
  returning id into v_payment_id;

  return query select v_order_id,v_payment_id,v_order_number,v_total_cents,v_weight;
end;
$function$;

revoke all on function public.wm_create_checkout_order(uuid,text,integer,text,jsonb,jsonb,double precision,double precision,text,text,boolean,boolean) from public, anon, authenticated;
grant execute on function public.wm_create_checkout_order(uuid,text,integer,text,jsonb,jsonb,double precision,double precision,text,text,boolean,boolean) to service_role;
