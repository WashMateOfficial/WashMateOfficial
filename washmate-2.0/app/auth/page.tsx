"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "../../lib/supabase/client";
import { trackAnalyticsEvent } from "../../lib/analytics";

function dashboardForRole(role: string | null | undefined) {
  if (role === "provider") return "/washer/dispatch";
  if (role === "admin") return "/admin/dispatch";
  return "/account";
}

export default function AuthPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup" | "forgot">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberDevice, setRememberDevice] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [nextPath, setNextPath] = useState("/account");

  useEffect(() => {
    setRememberDevice(document.cookie.split(";").some(part => part.trim() === "wm_remember_device=1"));
    const params = new URLSearchParams(window.location.search);
    if (params.get("mode") === "signup") setMode("signup");
    if (params.get("mode") === "forgot") setMode("forgot");
    const requestedNext = params.get("next");
    if (requestedNext && requestedNext.startsWith("/") && !requestedNext.startsWith("//")) setNextPath(requestedNext);
    if (params.get("confirmed") === "1") setMessage("Email confirmed. You can sign in now.");
    if (params.get("signed_out") === "1") setMessage("You have been signed out. You can now sign in with a different account.");
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (mode !== "forgot") {
        document.cookie = rememberDevice
          ? "wm_remember_device=1; Path=/; Max-Age=2592000; SameSite=Lax; Secure"
          : "wm_remember_device=; Path=/; Max-Age=0; SameSite=Lax; Secure";
      }
      const supabase = createClient();
      if (mode === "forgot") {
        const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/auth/callback?next=/auth/reset`,
        });
        if (resetError) throw resetError;
        setMessage("If an account exists for that email, Supabase will send a secure password-reset link. Check your inbox and spam folder.");
      } else if (mode === "signup") {
        const { data, error: authError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { full_name: name.trim() },
            emailRedirectTo: `${window.location.origin}/auth?confirmed=1&next=${encodeURIComponent(nextPath)}`,
          },
        });
        if (authError) throw authError;
        trackAnalyticsEvent("customer_signup_submitted", { method: "email" });
        if (data.session) {
          trackAnalyticsEvent("customer_signup_completed", { method: "email" });
          router.push(nextPath);
          router.refresh();
        } else {
          trackAnalyticsEvent("customer_signup_confirmation_required", { method: "email" });
          setMessage("Your account request was received. Check your email for the confirmation link, then return here to sign in.");
        }
      } else {
        const { data, error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (authError) throw authError;
        const { data: profile } = await supabase
          .from("profiles")
          .select("role")
          .eq("id", data.user.id)
          .maybeSingle();
        const params = new URLSearchParams(window.location.search);
        const hasExplicitNext = Boolean(params.get("next") && params.get("next")!.startsWith("/") && !params.get("next")!.startsWith("//"));
        const destination = hasExplicitNext ? nextPath : dashboardForRole(profile?.role);
        // A full navigation makes the newly written Supabase cookies the source of truth
        // and discards any client-side state left behind by the previous account.
        window.location.replace(destination);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "We couldn’t complete that request. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="booking-page">
      <nav className="nav wrap">
        <Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link>
        <Link className="booking-back" href="/">← Back to home</Link>
      </nav>
      <section className="booking-page-intro wrap">
        <span className="eyebrow"><span className="eyebrow-dot" /> YOUR WASHMATE ACCOUNT</span>
        <h1>{mode === "signup" ? <>A fresh start<br /><em>starts here.</em></> : mode === "forgot" ? <>Let’s get you<br /><em>back in.</em></> : <>Welcome<br /><em>back.</em></> }</h1>
        <p>{mode === "forgot" ? "Enter the email address on your account and we’ll send a secure reset link." : "Sign in to continue, or create an account to get started with WashMate."}</p>
      </section>
      <section className="wrap" style={{ maxWidth: 620, paddingBottom: 100 }}>
        <div className="customer-form" style={{ background: "#fff", borderRadius: 24, padding: "clamp(24px, 5vw, 48px)", boxShadow: "0 18px 60px rgba(27,45,37,.08)" }}>
          <div style={{ display: "flex", gap: 10, marginBottom: 28 }}>
            <button type="button" className={mode === "signin" ? "button button-dark" : "button button-light"} onClick={() => { setMode("signin"); setError(""); setMessage(""); }}>Sign in</button>
            <button type="button" className={mode === "signup" ? "button button-dark" : "button button-light"} onClick={() => { setMode("signup"); setError(""); setMessage(""); }}>Create account</button>
          </div>
          <form onSubmit={submit}>
            {mode === "signup" && <label className="form-field"><span>FULL NAME *</span><input autoComplete="name" value={name} onChange={e => setName(e.target.value)} required placeholder="Your full name" /></label>}
            <label className="form-field"><span>EMAIL ADDRESS *</span><input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required placeholder="you@example.com" /></label>
            {mode !== "forgot" && <label className="form-field"><span>PASSWORD *</span><input type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} minLength={8} value={password} onChange={e => setPassword(e.target.value)} required placeholder="At least 8 characters" /></label>}
            {mode !== "forgot" && <label style={{display:"flex",alignItems:"center",gap:10,marginTop:12,color:"#53675a",fontSize:13}}><input type="checkbox" checked={rememberDevice} onChange={event=>setRememberDevice(event.target.checked)} /> Remember this device for 30 days (only on this browser)</label>}
            {mode === "signin" && <button type="button" className="booking-back" onClick={() => {setMode("forgot");setError("");setMessage("");}}>Forgot password?</button>}
            {mode === "forgot" && <button type="button" className="booking-back" onClick={() => {setMode("signin");setError("");setMessage("");}}>Back to sign in</button>}
            {error && <p role="alert" style={{ color: "#a12c25", margin: "16px 0" }}>{error}</p>}
            {message && <p role="status" style={{ color: "#24634b", margin: "16px 0" }}>{message}</p>}
            <button className="button button-dark form-submit" type="submit" disabled={busy} style={{ marginTop: 22, width: "100%" }}>{busy ? "Please wait…" : mode === "signup" ? "Create my account" : mode === "forgot" ? "Send reset link" : "Sign in"} <span>→</span></button>
          </form>
          <p style={{ color: "#69756d", fontSize: 13, lineHeight: 1.6, marginTop: 22 }}>New accounts start with customer access. Provider and administrator permissions are assigned through a trusted review process, never by choosing a role here.</p>
        </div>
      </section>
    </main>
  );
}
