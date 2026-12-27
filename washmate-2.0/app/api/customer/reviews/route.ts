import { NextResponse } from "next/server";
import { createRequestClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(request:Request){
 const {user,error}=await createRequestClient(request);
 if(error||!user)return NextResponse.json({error:"Sign in to review your completed orders."},{status:401});
 try{
  const db=createAdminClient();
  const {data:orders,error:ordersError}=await db.from("orders").select("id,order_number,status,provider_id,created_at").eq("customer_id",user.id).eq("status","delivered").not("provider_id","is",null).order("created_at",{ascending:false}).limit(100);
  if(ordersError)throw ordersError;
  const ids=(orders??[]).map(x=>x.id);
  if(!ids.length)return NextResponse.json({orders:[]});
  const [{data:payments,error:paymentError},{data:reviews,error:reviewError},{data:profiles,error:profileError}]=await Promise.all([
   db.from("payments").select("order_id,status").in("order_id",ids).eq("status","succeeded"),
   db.from("washer_reviews").select("id,order_id,rating,review_text,status,created_at").in("order_id",ids),
   db.from("profiles").select("id,full_name").in("id",[...new Set((orders??[]).map(x=>x.provider_id))])
  ]);
  if(paymentError||reviewError||profileError)throw paymentError||reviewError||profileError;
  const paid=new Set((payments??[]).map(x=>x.order_id));
  const reviewByOrder=new Map((reviews??[]).map(x=>[x.order_id,x]));
  const nameById=new Map((profiles??[]).map(x=>[x.id,x.full_name||"Your washer"]));
  return NextResponse.json({orders:(orders??[]).filter(x=>paid.has(x.id)).map(x=>({
   id:x.id,order_number:x.order_number,washer_name:nameById.get(x.provider_id)||"Your washer",
   review:reviewByOrder.get(x.id)||null
  }))},{headers:{"Cache-Control":"private, no-store"}});
 }catch(e){console.error("Customer washer review list failed:",e);return NextResponse.json({error:"Your completed orders could not be loaded."},{status:500});}
}
export async function POST(request:Request){
 const {user,error}=await createRequestClient(request);
 if(error||!user)return NextResponse.json({error:"Sign in to submit a review."},{status:401});
 const body=await request.json().catch(()=>null);
 const orderId=typeof body?.orderId==="string"?body.orderId:"";
 const rating=Number(body?.rating);
 const reviewText=typeof body?.reviewText==="string"?body.reviewText.trim():"";
 const publicConsent=body?.publicConsent===true;
 if(!/^[0-9a-f-]{36}$/i.test(orderId)||!Number.isInteger(rating)||rating<1||rating>5||reviewText.length>2000)
  return NextResponse.json({error:"Choose a rating from 1 to 5 stars and keep written feedback under 2,000 characters."},{status:400});
 try{
  const db=createAdminClient();
  const [{data:order,error:orderError},{data:payment,error:paymentError}]=await Promise.all([
   db.from("orders").select("id,customer_id,provider_id,status").eq("id",orderId).eq("customer_id",user.id).maybeSingle(),
   db.from("payments").select("id").eq("order_id",orderId).eq("status","succeeded").limit(1).maybeSingle()
  ]);
  if(orderError||paymentError)throw orderError||paymentError;
  if(!order||order.status!=="delivered"||!order.provider_id||!payment)
   return NextResponse.json({error:"Reviews are available only for your successfully paid, completed orders."},{status:409});
  const {data:created,error:insertError}=await db.from("washer_reviews").insert({
   order_id:order.id,customer_id:user.id,provider_id:order.provider_id,rating,review_text:reviewText||null,public_consent:publicConsent
  }).select("id").single();
  if(insertError){
   if(insertError.code==="23505")return NextResponse.json({error:"A review has already been submitted for this order."},{status:409});
   throw insertError;
  }
  return NextResponse.json({ok:true,reviewId:created.id,status:"pending"});
 }catch(e){console.error("Customer washer review submission failed:",e);return NextResponse.json({error:"Your review could not be submitted."},{status:500});}
}