import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
export const runtime="nodejs";
export const dynamic="force-dynamic";
async function authorize(request:Request){
 const {supabase,user,error}=await createRequestClient(request);
 if(error||!user)return {response:NextResponse.json({error:"Sign in required."},{status:401})};
 const {data:profile,error:profileError}=await supabase.from("profiles").select("role").eq("id",user.id).maybeSingle();
 if(profileError||profile?.role!=="admin")return {response:NextResponse.json({error:"Administrator access required."},{status:403})};
 return {user};
}
export async function GET(request:Request){
 try{
  const auth=await authorize(request);if("response" in auth)return auth.response;
  const db=createAdminClient();
  const [{data:complaints,error:ce},{data:orders,error:oe},{data:ledger,error:le}]=await Promise.all([
   db.from("customer_complaints").select("id,order_id,customer_id,provider_id,category,description,status,admin_notes,point_deduction,created_at,reviewed_at").order("created_at",{ascending:false}).limit(250),
   db.from("orders").select("id,order_number,status,customer_id,provider_id,created_at").not("provider_id","is",null).order("created_at",{ascending:false}).limit(250),
   db.from("washer_point_ledger").select("provider_id,point_delta,created_at,complaint_id").order("created_at",{ascending:false}).limit(1000)
  ]);
  if(ce||oe||le)throw ce||oe||le;
  const ids=[...new Set([...(complaints??[]).flatMap(x=>[x.customer_id,x.provider_id]),...(orders??[]).flatMap(x=>[x.customer_id,x.provider_id])])];
  const {data:profiles,error:pe}=ids.length?await db.from("profiles").select("id,full_name").in("id",ids):{data:[],error:null};
  if(pe)throw pe;
  const names=new Map((profiles??[]).map(x=>[x.id,x.full_name||"Account"]));
  const points=new Map<string,number>();
  for(const row of ledger??[])points.set(row.provider_id,(points.get(row.provider_id)||0)+Number(row.point_delta));
  return NextResponse.json({
   complaints:(complaints??[]).map(x=>({...x,customer_name:names.get(x.customer_id)||"Customer",washer_name:names.get(x.provider_id)||"Assigned washer"})),
   orders:(orders??[]).map(x=>({...x,customer_name:names.get(x.customer_id)||"Customer",washer_name:names.get(x.provider_id)||"Assigned washer"})),
   washer_points:[...points.entries()].map(([provider_id,net_points])=>({provider_id,washer_name:names.get(provider_id)||"Washer",net_points}))
  });
 }catch(error){console.error("Admin complaints load failed:",error);return NextResponse.json({error:"Customer complaints could not be loaded."},{status:500});}
}
export async function POST(request:Request){
 try{
  const auth=await authorize(request);if("response" in auth)return auth.response;
  const body=await request.json().catch(()=>null);
  const orderId=typeof body?.orderId==="string"?body.orderId:"";
  const category=typeof body?.category==="string"?body.category:"";
  const description=typeof body?.description==="string"?body.description.trim():"";
  const allowed=["late_pickup","late_delivery","missing_items","damaged_items","cleanliness","quality_of_service","communication","pricing_or_payment","other"];
  if(!/^[0-9a-f-]{36}$/i.test(orderId)||!allowed.includes(category)||description.length<10||description.length>4000)
   return NextResponse.json({error:"Choose an assigned order and category, and enter at least 10 characters of detail."},{status:400});
  const db=createAdminClient();
  const {data:order,error}=await db.from("orders").select("id,customer_id,provider_id").eq("id",orderId).maybeSingle();
  if(error)throw error;
  if(!order?.provider_id)return NextResponse.json({error:"This order has no assigned washer. Complaints must be linked to an assigned order."},{status:409});
  const {data:created,error:insertError}=await db.from("customer_complaints").insert({
   order_id:order.id,customer_id:order.customer_id,provider_id:order.provider_id,category,description,recorded_by:auth.user.id
  }).select("id").single();
  if(insertError)throw insertError;
  return NextResponse.json({ok:true,complaintId:created.id});
 }catch(error){console.error("Admin complaint create failed:",error);return NextResponse.json({error:"Complaint could not be recorded."},{status:500});}
}
export async function PATCH(request:Request){
 try{
  const auth=await authorize(request);if("response" in auth)return auth.response;
  const body=await request.json().catch(()=>null);
  const complaintId=typeof body?.complaintId==="string"?body.complaintId:"";
  const status=typeof body?.status==="string"?body.status:"";
  const deduction=Number(body?.pointDeduction??0);
  const notes=typeof body?.adminNotes==="string"?body.adminNotes:"";
  if(!/^[0-9a-f-]{36}$/i.test(complaintId)||!["in_review","upheld","dismissed"].includes(status)||!Number.isInteger(deduction)||deduction<0||deduction>10)
   return NextResponse.json({error:"Review details are invalid. Deductions must be whole numbers from 0 to 10."},{status:400});
  const db=createAdminClient();
  const {data,error}=await db.rpc("wm_admin_review_customer_complaint",{
   p_complaint_id:complaintId,p_admin_user_id:auth.user.id,p_status:status,p_point_deduction:deduction,p_admin_notes:notes
  });
  if(error)return NextResponse.json({error:error.message||"Complaint review could not be saved."},{status:409});
  return NextResponse.json(data);
 }catch(error){console.error("Admin complaint review failed:",error);return NextResponse.json({error:"Complaint review could not be saved."},{status:500});}
}