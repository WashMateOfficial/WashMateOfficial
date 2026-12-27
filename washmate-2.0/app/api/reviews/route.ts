import {NextResponse} from "next/server";
import {createAdminClient} from "@/lib/supabase/admin";
export const dynamic="force-dynamic";
export async function GET(){
 try{
  const db=createAdminClient();
  const {data:reviews,error}=await db.from("washer_reviews").select("id,rating,review_text,public_consent,created_at").eq("status","approved").order("created_at",{ascending:false}).limit(60);
  if(error)throw error;
  const ratings=(reviews??[]).map(r=>Number(r.rating));
  return NextResponse.json({
   reviews:(reviews??[]).filter(r=>!!r.review_text&&r.public_consent).map(r=>({id:r.id,rating:r.rating,review_text:r.review_text,month:new Date(r.created_at).toLocaleDateString("en-US",{month:"long",year:"numeric"})})),
   review_count:ratings.length,
   average_rating:ratings.length?ratings.reduce((s,v)=>s+v,0)/ratings.length:null
  },{headers:{"Cache-Control":"public, max-age=60, stale-while-revalidate=300"}});
 }catch(e){console.error("Public review feed failed:",e);return NextResponse.json({error:"Customer reviews are temporarily unavailable."},{status:500});}
}