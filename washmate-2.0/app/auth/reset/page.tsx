"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "../../../lib/supabase/client";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(""); setMessage("");
    if (password.length < 8) { setError("Use at least 8 characters."); return; }
    if (password !== confirm) { setError("The passwords do not match."); return; }
    setBusy(true);
    try {
      const supabase = createClient();
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;
      setMessage("Your password was updated. You can now continue to your account.");
      setTimeout(() => router.push("/account"), 1200);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "This reset link may have expired. Request a new one.");
    } finally { setBusy(false); }
  }

  return <main className="booking-page">
    <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><Link className="booking-back" href="/auth">← Sign in</Link></nav>
    <section className="booking-page-intro wrap"><span className="eyebrow"><span className="eyebrow-dot" /> ACCOUNT RECOVERY</span><h1>Reset your <em>password.</em></h1><p>Choose a new password for your WashMate account.</p></section>
    <section className="wrap" style={{maxWidth:620,paddingBottom:100}}><form className="customer-form" onSubmit={submit} style={{background:"#fff",borderRadius:24,padding:32}}>
      <label className="form-field"><span>NEW PASSWORD *</span><input type="password" minLength={8} autoComplete="new-password" required value={password} onChange={e=>setPassword(e.target.value)} /></label>
      <label className="form-field"><span>CONFIRM PASSWORD *</span><input type="password" minLength={8} autoComplete="new-password" required value={confirm} onChange={e=>setConfirm(e.target.value)} /></label>
      {error && <p role="alert" style={{color:"#a12c25"}}>{error}</p>}
      {message && <p role="status" style={{color:"#24634b"}}>{message}</p>}
      <button className="button button-dark form-submit" disabled={busy} style={{width:"100%"}}>{busy ? "Saving…" : "Update password →"}</button>
    </form></section>
  </main>;
}
