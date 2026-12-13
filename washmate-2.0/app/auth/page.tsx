"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "../../lib/supabase/client";
import { trackAnalyticsEvent } from "../../lib/analytics";

function getSiteOrigin(): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  return configured ? new URL(configured).origin : window.location.origin;
}

function withTimeout<T>(promise: Promise<T>, milliseconds: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error(message)), milliseconds);
    promise.then(
      value => { window.clearTimeout(timeout); resolve(value); },
      error => { window.clearTimeout(timeout); reject(error); }
    );
  });
}

export default function AuthPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup" | "forgot">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [nextPath, setNextPath] = useState("/account");
  const [authMethod, setAuthMethod] = useState<"email" | "phone">("email");
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("mode") === "signup") setMode("signup");
    if (params.get("mode") === "forgot") setMode("forgot");
    const requestedNext = params.get("next");
    if (requestedNext && requestedNext.startsWith("/") && !requestedNext.startsWith("//")) setNextPath(requestedNext);
    if (params.get("confirmed") === "1") setMessage("Email confirmed. You can sign in now.");
    if (params.get("error") === "oauth_callback_missing_code") setError("Google sign-in did not return an authorization code. Please try again.");
    if (params.get("error") === "oauth_callback_failed") setError("We could not finish Google sign-in. Please try again.");
    if (params.get("error") === "recovery_link_invalid") setError("This sign-in or recovery link has expired or could not be verified. Please try again.");
  }, []);

  async function continueWithGoogle() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const supabase = createClient();
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${getSiteOrigin()}/auth/callback?next=${encodeURIComponent(nextPath)}`,
        },
      });
      if (oauthError) throw oauthError;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to start Google sign-in. Please try again.");
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const supabase = createClient();
      if (authMethod === "phone" && mode !== "forgot") {
        if (!otpSent) {
          const { error: otpError } = await supabase.auth.signInWithOtp({ phone: phone.trim(), options: { shouldCreateUser: mode === "signup", data: mode === "signup" ? { full_name: name.trim() } : undefined } });
          if (otpError) throw otpError;
          setOtpSent(true);
          setMessage("A verification code was sent by text. Enter it below to finish signing in.");
        } else {
          const { error: verifyError } = await supabase.auth.verifyOtp({ phone: phone.trim(), token: otp.trim(), type: "sms" });
          if (verifyError) throw verifyError;
          router.push(nextPath); router.refresh();
        }
        return;
      }
      if (mode === "forgot") {
        const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${getSiteOrigin()}/auth/callback?next=/auth/reset`,
        });
        if (resetError) throw resetError;
        setMessage("If an account exists for that email, Supabase will send a secure password-reset link. Check your inbox and spam folder.");
      } else if (mode === "signup") {
        const { data, error: authError } = await withTimeout(supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { full_name: name.trim() },
            emailRedirectTo: `${getSiteOrigin()}/auth/callback?next=${encodeURIComponent(`/auth?confirmed=1&next=${encodeURIComponent(nextPath)}`)}`,
          },
        }), 15000, "Signup is taking longer than expected. Check your email before trying again; if no confirmation arrives, try again in a moment.");
        if (authError) throw authError;
        try { trackAnalyticsEvent("customer_signup_submitted", { method: "email" }); } catch { /* Analytics must never block account creation. */ }
        if (data.session) {
          try { trackAnalyticsEvent("customer_signup_completed", { method: "email" }); } catch { /* Analytics must never block account creation. */ }
          router.push(nextPath);
          router.refresh();
        } else {
          try { trackAnalyticsEvent("customer_signup_confirmation_required", { method: "email" }); } catch { /* Analytics must never block account creation. */ }
          setMessage("Your account request was received. Check your email for the confirmation link, then return here to sign in.");
        }
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (authError) throw authError;
        router.push(nextPath);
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
        <h1>{mode === "signup" ? <>A fresh start<br /><em>starts here.</em></> : mode === "forgot" ? <>Let’s get you<br /><em>back in.</em></> : <>Welcome<br /><em>back.</em></> }</h1>
        <p>{mode === "forgot" ? "Enter the email address on your account and we’ll send a secure reset link." : "Sign in to continue, or create an account to get started with WashMate."}</p>
      </section>
      <section className="wrap" style={{ maxWidth: 620, paddingBottom: 100 }}>
        <div className="customer-form" style={{ background: "#fff", borderRadius: 24, padding: "clamp(24px, 5vw, 48px)", boxShadow: "0 18px 60px rgba(27,45,37,.08)" }}>
          <div style={{ display: "flex", gap: 10, marginBottom: 18 }}>
            <button type="button" className={mode === "signin" ? "button button-dark" : "button button-light"} onClick={() => { setMode("signin"); setOtpSent(false); setOtp(""); setError(""); setMessage(""); }}>Sign in</button>
            <button type="button" className={mode === "signup" ? "button button-dark" : "button button-light"} onClick={() => { setMode("signup"); setOtpSent(false); setOtp(""); setError(""); setMessage(""); }}>Create account</button>
          </div>
          {mode !== "forgot" && <div style={{ display: "flex", gap: 10, marginBottom: 22 }}>
            <button type="button" className={authMethod === "email" ? "button button-dark" : "button button-light"} onClick={() => { setAuthMethod("email"); setOtpSent(false); setError(""); setMessage(""); }}>Email</button>
            <button type="button" className={authMethod === "phone" ? "button button-dark" : "button button-light"} onClick={() => { setAuthMethod("phone"); setOtpSent(false); setError(""); setMessage(""); }}>Phone verification</button>
          </div>}
          {mode !== "forgot" && <button type="button" className="button button-light" onClick={continueWithGoogle} disabled={busy} style={{ width: "100%", marginBottom: 20 }}>Continue with Google</button>}
          <form onSubmit={submit}>
            {authMethod === "phone" && mode === "signup" && <label className="form-field"><span>FULL NAME *</span><input autoComplete="name" value={name} onChange={e => setName(e.target.value)} required placeholder="Your full name" /></label>}
            {authMethod === "phone" && mode !== "forgot" ? <>
              <label className="form-field"><span>PHONE NUMBER *</span><input type="tel" autoComplete="tel" value={phone} onChange={e => setPhone(e.target.value)} required placeholder="+1 555 555 0123" /></label>
              {otpSent && <label className="form-field"><span>TEXT MESSAGE VERIFICATION CODE *</span><input inputMode="numeric" autoComplete="one-time-code" value={otp} onChange={e => setOtp(e.target.value)} required placeholder="Enter the code we texted you" /></label>}
            </> : <>
              {mode === "signup" && <label className="form-field"><span>FULL NAME *</span><input autoComplete="name" value={name} onChange={e => setName(e.target.value)} required placeholder="Your full name" /></label>}
              <label className="form-field"><span>EMAIL ADDRESS *</span><input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required placeholder="you@example.com" /></label>
              {mode !== "forgot" && <label className="form-field"><span>PASSWORD *</span><input type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} minLength={8} value={password} onChange={e => setPassword(e.target.value)} required placeholder="At least 8 characters" /></label>}
            </>}
            {mode === "signin" && <button type="button" className="booking-back" onClick={() => {setMode("forgot");setError("");setMessage("");}}>Forgot password?</button>}
            {mode === "forgot" && <button type="button" className="booking-back" onClick={() => {setMode("signin");setError("");setMessage("");}}>Back to sign in</button>}
            {error && <p role="alert" style={{ color: "#a12c25", margin: "16px 0" }}>{error}</p>}
            {message && <p role="status" style={{ color: "#24634b", margin: "16px 0" }}>{message}</p>}
            <button className="button button-dark form-submit" type="submit" disabled={busy} style={{ marginTop: 22, width: "100%" }}>{busy ? "Please wait…" : authMethod === "phone" && otpSent ? "Verify phone number" : authMethod === "phone" ? "Text me a verification code" : mode === "signup" ? "Create my account" : mode === "forgot" ? "Send reset link" : "Sign in"} <span>→</span></button>
          </form>
          <p style={{ color: "#69756d", fontSize: 13, lineHeight: 1.6, marginTop: 22 }}>Phone verification requires SMS authentication to be enabled in Supabase, and Google sign-in requires the Google provider to be configured. New accounts start with customer access. Provider and administrator permissions are assigned through a trusted review process, never by choosing a role here.</p>
        </div>
      </section>
    </main>
  );
}
