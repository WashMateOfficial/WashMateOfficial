import Link from "next/link";
import {redirect} from "next/navigation";
import {createClient} from "../../../lib/supabase/server";
import AdminReviewsDashboard from "./AdminReviewsDashboard";
export const dynamic="force-dynamic";
export default async function AdminReviewsPage(){
 const supabase=await createClient();const {data:{user}}=await supabase.auth.getUser();
 if(!user)redirect("/auth?next=%2Fadmin%2Freviews");
 const {data:profile}=await supabase.from("profiles").select("role").eq("id",user.id).maybeSingle();
 if(profile?.role!=="admin")return <main className="booking-page"><section className="booking-page-intro wrap"><h1>Administrator access required.</h1><p>This page is restricted to WashMate administrators.</p><Link href="/account">Return to your account</Link></section></main>;
 return <main className="booking-page"><nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><div style={{display:"flex",gap:14,flexWrap:"wrap"}}><Link className="booking-back" href="/admin/washers">Washer administration</Link><Link className="booking-back" href="/admin/complaints">Complaints & points</Link></div></nav>
 <section className="booking-page-intro wrap"><span className="eyebrow"><span className="eyebrow-dot" /> WASHMATE OPERATIONS</span><h1>Washer reviews<br /><em>& achievements.</em></h1><p>Moderate verified customer reviews and track service milestones for every washer.</p></section><AdminReviewsDashboard /></main>;
}