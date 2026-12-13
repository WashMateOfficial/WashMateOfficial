"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type Membership = { status: string; current_period_end: string | null; trial_end: string | null; cancel_at_period_end: boolean } | null;

export default function MembershipPage() {
  const [membership, setMembership] = useState<Membership>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const supabase = createClient();
        const { data: { user } } = await supabase.auth.getUser();
        if (!active) return;
        setSignedIn(Boolean(user));
        if (user) {
          const { data } = await supabase.from("customer_memberships")
            .select("status,current_period_end,trial_end,cancel_at_period_end")
            .eq("customer_id", user.id).maybeSingle();
          if (active) setMembership(data ?? null);
        }
      } catch { if (active) setMessage("We couldn't load your membership status. Please refresh."); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, []);

  async function goTo(endpoint: string) {
    setBusy(true); setMessage("");
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) { setMessage("Please sign in first."); return; }
      const response = await fetch(endpoint, { method: "POST", headers: { Authorization: `Bearer ${session.access_token}` } });
      const result = await response.json();
      if (!response.ok || !result.url) throw new Error(result.error || "Unable to continue.");
      window.location.assign(result.url);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to continue."); }
    finally { setBusy(false); }
  }

  const activeMember = membership && ["trialing", "active"].includes(membership.status);
  const date = (value: string | null) => value ? new Date(value).toLocaleDateString() : "Not available";

  return <main className="booking-page">
    <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><Link className="booking-back" href="/book">Book laundry</Link></nav>
    <section className="booking-page-intro wrap" style={{ maxWidth: 720 }}>
      <span className="eyebrow"><span className="eyebrow-dot" /> WASHMATE MEMBERSHIP</span>
      <h1>More savings on<br /><em>every laundry day.</em></h1>
      <p>Get 10% off the laundry-service portion of eligible orders for $2.99 per month. Pickup and delivery fees and applicable taxes are not discounted.</p>
      <div className="booking-card" style={{ padding: 24, marginTop: 24 }}>
        <h2>$2.99 / month</h2>
        <p>Includes a 14-day free trial, then renews monthly until cancelled. You can cancel through Stripe membership management.</p>
        <p><strong>Member discount:</strong> 10% off laundry service, applied automatically at checkout while your membership is active or in its trial.</p>
        {loading ? <p>Loading membership status…</p> : !signedIn ? <p><Link href="/auth">Sign in</Link> to enroll or view your membership.</p> : activeMember ? <>
          <p><strong>Status:</strong> {membership?.status === "trialing" ? "Free trial" : "Active"}{membership?.cancel_at_period_end ? " · Scheduled to cancel" : ""}</p>
          <p><strong>Current period ends:</strong> {date(membership?.current_period_end ?? null)}</p>
          {membership?.trial_end && membership.status === "trialing" ? <p><strong>Trial ends:</strong> {date(membership.trial_end)}</p> : null}
          <button className="button-primary" disabled={busy} onClick={() => goTo("/api/membership/portal")}>{busy ? "Opening…" : "Manage or cancel membership"}</button>
        </> : <button className="button-primary" disabled={busy} onClick={() => goTo("/api/membership/checkout")}>{busy ? "Opening secure checkout…" : "Start 14-day free trial"}</button>}
        {message ? <p role="alert">{message}</p> : null}
        <p className="muted" style={{ fontSize: 13 }}>Secure billing is handled by Stripe. No membership charge is made by this page itself. Membership enrollment is currently test-mode only.</p>
      </div>
    </section>
  </main>;
}
