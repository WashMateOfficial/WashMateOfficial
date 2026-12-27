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
 const auth=await authorize(request);if("response" in auth)return auth.response;
 try{
  const db=createAdminClient();
  const [{data:reviews,error:reviewError},{data:deliveredOrders,error:orderError},{data:ledger,error:ledgerError}]=await Promise.all([
   db.from("washer_reviews").select("id,order_id,customer_id,provider_id,rating,review_text,public_consent,status,admin_notes,created_at,moderated_at").order("created_at",{ascending:false}).limit(300),
   db.from("orders").select("id,provider_id").eq("status","delivered").not("provider_id","is",null).limit(5000),
   db.from("washer_point_ledger").select("provider_id,point_delta").limit(5000)
  ]);
  if(reviewError||orderError||ledgerError)throw reviewError||orderError||ledgerError;
  const deliveredIds=(deliveredOrders??[]).map(x=>x.id);
  const {data:paidRows,error:paidError}=deliveredIds.length?await db.from("payments").select("order_id").in("order_id",deliveredIds).eq("status","succeeded"):{data:[],error:null};
  if(paidError)throw paidError;
  const paidOrderIds=new Set((paidRows??[]).map(x=>x.order_id));
  const orders=(deliveredOrders??[]).filter(x=>paidOrderIds.has(x.id));
  const ids=[...new Set([...(reviews??[]).flatMap(x=>[x.customer_id,x.provider_id]),...orders.map(x=>x.provider_id)])];
  const {data:profiles,error:profileError}=ids.length?await db.from("profiles").select("id,full_name").in("id",ids):{data:[],error:null};
  if(profileError)throw profileError;
  const names=new Map((profiles??[]).map(x=>[x.id,x.full_name||"WashMate member"]));
  const aggregates=new Map<string,{completedOrders:number;ratings:number[];reviewCount:number}>();
  for(const o of orders??[]){const a=aggregates.get(o.provider_id)||{completedOrders:0,ratings:[],reviewCount:0};a.completedOrders++;aggregates.set(o.provider_id,a);}
  for(const r of reviews??[]){if(r.status!=="approved")continue;const a=aggregates.get(r.provider_id)||{completedOrders:0,ratings:[],reviewCount:0};a.ratings.push(Number(r.rating));a.reviewCount++;aggregates.set(r.provider_id,a);}
  const washers=[...aggregates.entries()].map(([provider_id,a])=>{
   const averageRating=a.ratings.length?a.ratings.reduce((s,v)=>s+v,0)/a.ratings.length:null;
   const achievements:string[]=[];let achievementPoints=0;
   if(a.completedOrders>=1){achievements.push("First completed order");achievementPoints+=1;}
   if(a.completedOrders>=10){achievements.push("10-order milestone");achievementPoints+=5;}
   if(a.completedOrders>=25){achievements.push("25-order milestone");achievementPoints+=10;}
   if(a.reviewCount>=5&&averageRating!==null&&averageRating>=4.8){achievements.push("Five-star service");achievementPoints+=5;}
   if(a.reviewCount>=20&&averageRating!==null&&averageRating>=4.8){achievements.push("Customer favorite");achievementPoints+=10;}
   if(a.reviewCount>=10&&averageRating!==null&&averageRating>=4.5){achievements.push("Consistent performer");achievementPoints+=5;}
   const complaintPointAdjustments=(ledger??[]).filter(x=>x.provider_id===provider_id).reduce((sum,x)=>sum+Number(x.point_delta),0);
   return {provider_id,washer_name:names.get(provider_id)||"Washer",completed_orders:a.completedOrders,approved_reviews:a.reviewCount,average_rating:averageRating,achievements,achievement_points:achievementPoints,complaint_point_adjustments:complaintPointAdjustments,net_points:achievementPoints+complaintPointAdjustments};
  }).sort((a,b)=>(b.average_rating??0)-(a.average_rating??0)||b.completed_orders-a.completed_orders);
  return NextResponse.json({
   reviews:(reviews??[]).map(x=>({...x,customer_name:names.get(x.customer_id)||"Customer",washer_name:names.get(x.provider_id)||"Washer"})),
   washers
  });
 }catch(e){console.error("Admin washer review dashboard failed:",e);return NextResponse.json({error:"Washer reviews could not be loaded."},{status:500});}
}
export async function PATCH(request:Request){
 const auth=await authorize(request);if("response" in auth)return auth.response;
 const body=await request.json().catch(()=>null);
 const reviewId=typeof body?.reviewId==="string"?body.reviewId:"";
 const status=typeof body?.status==="string"?body.status:"";
 const notes=typeof body?.adminNotes==="string"?body.adminNotes.trim().slice(0,2000):"";
 if(!/^[0-9a-f-]{36}$/i.test(reviewId)||!["approved","rejected"].includes(status))
  return NextResponse.json({error:"Choose a review and a valid moderation decision."},{status:400});
 try{
  const db=createAdminClient();
  const {data,error}=await db.from("washer_reviews").update({
   status,admin_notes:notes||null,moderated_by:auth.user.id,moderated_at:new Date().toISOString(),updated_at:new Date().toISOString()
  }).eq("id",reviewId).eq("status","pending").select("id,status").maybeSingle();
  if(error)throw error;
  if(!data)return NextResponse.json({error:"This review has already been moderated or no longer exists."},{status:409});
  return NextResponse.json({ok:true,status:data.status});
 }catch(e){console.error("Admin review moderation failed:",e);return NextResponse.json({error:"Review moderation could not be saved."},{status:500});}
}