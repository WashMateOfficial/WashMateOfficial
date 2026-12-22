import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import CustomerSettings from "./CustomerSettings";
export const dynamic = "force-dynamic";
export default async function AccountSettingsPage(){
 const supabase=await createClient();const {data:{user}}=await supabase.auth.getUser();
 if(!user)redirect("/auth?next=%2Faccount%2Fsettings");
 return <main className="booking-page"><nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><Link className="booking-back" href="/account">← Back to account</Link></nav><section className="booking-page-intro wrap"><span className="eyebrow">CUSTOMER SETTINGS</span><h1>Your details,<br/><em>all in one place.</em></h1><p>Update your profile and manage saved pickup addresses.</p></section><section className="wrap" style={{maxWidth:760,paddingBottom:100}}><CustomerSettings email={user.email??""}/></section></main>;
}