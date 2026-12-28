import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "../../../lib/supabase/server";
import DispatchDashboard from "./DispatchDashboard";

export const dynamic = "force-dynamic";

export default async function AdminDispatchPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth?next=%2Fadmin%2Fdispatch");

  const { data: profile } = await supabase
    .from("profiles")
    .select("role,full_name")
    .eq("id", user.id)
    .maybeSingle();

  if (profile?.role !== "admin") {
    return <main className="booking-page"><section className="booking-page-intro wrap">
      <h1>Administrator access required.</h1>
      <p>This operations page is restricted to WashMate administrators.</p>
      <Link href="/account">Return to your account</Link>
    </section></main>;
  }

  return <><div className="wrap" style={{ paddingTop: 18 }}><div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}><Link className="booking-back" href="/admin/payout-settings">Contractor compensation →</Link><Link className="booking-back" href="/admin/square">Company Square account →</Link></div></div><DispatchDashboard adminName={profile.full_name ?? "WashMate admin"} /></>;
}
