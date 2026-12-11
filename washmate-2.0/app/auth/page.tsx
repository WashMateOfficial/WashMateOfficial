"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "../../lib/supabase/client";
import { trackAnalyticsEvent } from "../../lib/analytics";

export default function AuthPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [nextPath, setNextPath] = useState("/account");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("mode") === "signup") setMode("signup");
    const requestedNext = params.get("next");
    if (requestedNext && requestedNext.startsWith("/") && !requestedNext.startsWith("//")) setNextPath(requestedNext);
    if (params.get("confirmed") === "1") setMessage("Email confirmed. You can sign in now.");
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const supabase = createClient();
      if (mode === "signup") {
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
        const { error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (authError) throw authError;
        router.push("/account");
        router.refresh();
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
        <h1>{mode === "signup" ? <>A fresh start<br /><em>starts here.</em></> : <>Welcome<br /><em>back.</em></>}</h1>
        <p>Sign in to continue, or create an account to get started with WashMate.</p>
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
            <label className="form-field"><span>PASSWORD *</span><input type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} minLength={8} value={password} onChange={e => setPassword(e.target.value)} required placeholder="At least 8 characters" /></label>
            {error && <p role="alert" style={{ color: "#a12c25", margin: "16px 0" }}>{error}</p>}
            {message && <p role="status" style={{ color: "#24634b", margin: "16px 0" }}>{message}</p>}
            <button className="button button-dark form-submit" type="submit" disabled={busy} style={{ marginTop: 22, width: "100%" }}>{busy ? "Please wait…" : mode === "signup" ? "Create my account" : "Sign in"} <span>→</span></button>
          </form>
          <p style={{ color: "#69756d", fontSize: 13, lineHeight: 1.6, marginTop: 22 }}>New accounts start with customer access. Provider and administrator permissions are assigned through a trusted review process, never by choosing a role here.</p>
        </div>
      </section>
    </main>
  );
}
