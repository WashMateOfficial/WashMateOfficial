import {NextResponse} from "next/server";
import {createRequestClient} from "@/lib/supabase/server";
import {createAdminClient} from "@/lib/supabase/admin";
export const dynamic="force-dynamic";
export const runtime="nodejs";
export async function GET(request:Request){
 const {supabase,user,error}=await createRequestClient(request);
 if(error||!user)return NextResponse.json({error:"Sign in required."},{status:401});
 const {data:profile,error:profileError}=await supabase.from("profiles").select("role").eq("id",user.id).maybeSingle();
 if(profileError||profile?.role!=="provider")return NextResponse.json({error:"Approved washer access required."},{status:403});
 try{
  const db=createAdminClient();
  const {data:orders,error:ordersError}=await db.from("orders").select("id").eq("provider_id",user.id).eq("status","delivered").limit(5000);
  if(ordersError)throw ordersError;
  const ids=(orders??[]).map(x=>x.id);
  const [{data:payments,error:paymentsError},{data:reviews,error:reviewsError},{data:ledger,error:ledgerError}]=await Promise.all([
   ids.length?db.from("payments").select("order_id").in("order_id",ids).eq("status","succeeded"):{data:[],error:null},
   db.from("washer_reviews").select("rating").eq("provider_id",user.id).eq("status","approved").limit(1000),
   db.from("washer_point_ledger").select("point_delta").eq("provider_id",user.id).limit(1000)
  ]);
  if(paymentsError||reviewsError||ledgerError)throw paymentsError||reviewsError||ledgerError;
  const completedOrders=new Set((payments??[]).map(x=>x.order_id)).size;
  const ratings=(reviews??[]).map(x=>Number(x.rating));
  const averageRating=ratings.length?ratings.reduce((s,v)=>s+v,0)/ratings.length:null;
  const achievements:string[]=[];let achievementPoints=0;
  if(completedOrders>=1){achievements.push("First completed order");achievementPoints+=1;}
  if(completedOrders>=10){achievements.push("10-order milestone");achievementPoints+=5;}
  if(completedOrders>=25){achievements.push("25-order milestone");achievementPoints+=10;}
  if(ratings.length>=5&&averageRating!==null&&averageRating>=4.8){achievements.push("Five-star service");achievementPoints+=5;}
  if(ratings.length>=20&&averageRating!==null&&averageRating>=4.8){achievements.push("Customer favorite");achievementPoints+=10;}
  if(ratings.length>=10&&averageRating!==null&&averageRating>=4.5){achievements.push("Consistent performer");achievementPoints+=5;}
  const complaintPointAdjustments=(ledger??[]).reduce((s,x)=>s+Number(x.point_delta),0);
  return NextResponse.json({completed_orders:completedOrders,approved_reviews:ratings.length,average_rating:averageRating,achievements,achievement_points:achievementPoints,complaint_point_adjustments:complaintPointAdjustments,net_points:achievementPoints+complaintPointAdjustments},{headers:{"Cache-Control":"private, no-store"}});
 }catch(e){console.error("Washer performance load failed:",e);return NextResponse.json({error:"Washer performance could not be loaded."},{status:500});}
}