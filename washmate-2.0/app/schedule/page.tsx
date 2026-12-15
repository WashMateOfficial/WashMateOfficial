"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
type WindowOption = { start: string; end: string; remaining: number; available: boolean };
type PaymentStatus = { paymentStatus?: string; orderStatus?: string; confirmed?: boolean; pickupWindowStart?: string | null; pickupWindowEnd?: string | null; backupPickupOption?: { pickupDate?: string; windowStart?: string; windowEnd?: string } | null; orderNumber?: string | number | null; error?: string };
function centralDateString() {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}
function formatTime(value: string) {
  const [hourText, minute] = value.slice(0, 5).split(":");
  const hour = Number(hourText);
  return `${hour % 12 || 12}:${minute} ${hour >= 12 ? "PM" : "AM"}`;
}
export default function SchedulePickupPage() {
  const [paymentId, setPaymentId] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [payment, setPayment] = useState<PaymentStatus | null>(null);
  const [checkingPayment, setCheckingPayment] = useState(true);
  const [date, setDate] = useState(centralDateString);
  const [windows, setWindows] = useState<WindowOption[]>([]);
  const [selected, setSelected] = useState("");
  const [selectedBackup, setSelectedBackup] = useState("");
  const [loadingWindows, setLoadingWindows] = useState(false);
  const [availabilityError, setAvailabilityError] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [reserved, setReserved] = useState(false);
  const [launchTermsAccepted, setLaunchTermsAccepted] = useState(false);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("payment_id") ?? "";
    const legacySessionId = params.get("session_id") ?? "";
    setPaymentId(id);
    setSessionId(legacySessionId);
    if (!id && !legacySessionId) { setPayment({ error: "We could not find the completed payment. Open your WashMate account or contact support." }); setCheckingPayment(false); return; }
    const statusUrl = id
      ? `/api/checkout/status?payment_id=${encodeURIComponent(id)}`
      : `/api/checkout/status?session_id=${encodeURIComponent(legacySessionId)}`;
    let active = true;
    const verify = async () => {
      let latest: PaymentStatus | null = null;
      for (let attempt = 0; attempt < 12 && active; attempt += 1) {
        try {
          const response = await fetch(statusUrl, { cache: "no-store" });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || "Payment status is unavailable.");
          latest = data as PaymentStatus;
          if (latest.paymentStatus === "paid" && ["placed", "awaiting_pickup_scheduling"].includes(latest.orderStatus ?? "")) break;
        } catch (e) { latest = { error: e instanceof Error ? e.message : "Payment status is unavailable." }; }
        if (attempt < 11) await new Promise((resolve) => window.setTimeout(resolve, 1500));
      }
      if (active) { setPayment(latest ?? { error: "We could not verify this payment." }); setCheckingPayment(false); if (latest?.pickupWindowStart) setReserved(true); }
    };
    void verify();
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!payment?.confirmed || payment.pickupWindowStart || reserved) return;
    let active = true;
    setLoadingWindows(true); setAvailabilityError(""); setSelected("");
    fetch(`/api/pickup-windows?date=${encodeURIComponent(date)}`, { cache: "no-store" })
      .then(async (response) => { const data = await response.json(); if (!response.ok) throw new Error(data.error || "Pickup availability is unavailable."); if (active) setWindows(data.windows ?? []); setSelected(""); setSelectedBackup(""); })
      .catch((e) => { if (active) { setWindows([]); setAvailabilityError(e instanceof Error ? e.message : "Pickup availability is unavailable."); } })
      .finally(() => { if (active) setLoadingWindows(false); });
    return () => { active = false; };
  }, [date, payment?.confirmed, payment?.pickupWindowStart, reserved]);
  async function reservePickup() {
    if ((!paymentId && !sessionId) || !selected || saving) return;
    if (!launchTermsAccepted) {
      setError("Please confirm that you understand the launch-period fulfillment notice before scheduling.");
      return;
    }
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/pickup-windows/reserve", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paymentId, sessionId, pickupDate: date, windowStart: selected, backupWindowStart: selectedBackup }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "That pickup time could not be reserved.");
      const statusUrl = paymentId
        ? `/api/checkout/status?payment_id=${encodeURIComponent(paymentId)}`
        : `/api/checkout/status?session_id=${encodeURIComponent(sessionId)}`;
      const statusResponse = await fetch(statusUrl, { cache: "no-store" });
      const statusData = await statusResponse.json();
      if (!statusResponse.ok) throw new Error(statusData.error || "Pickup was reserved, but its confirmation could not be loaded. Refresh this page.");
      setPayment(statusData as PaymentStatus);
      setReserved(true);
    } catch (e) { setError(e instanceof Error ? e.message : "That pickup time could not be reserved."); setSelected(""); }
    finally { setSaving(false); }
  }
  const existingLabel = payment?.pickupWindowStart ? new Date(payment.pickupWindowStart).toLocaleString("en-US", { timeZone: "America/Chicago", weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }) + " – " + new Date(payment.pickupWindowEnd ?? payment.pickupWindowStart).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" }) + " CT" : null;
  return <main className="booking-page">
    <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><Link className="booking-back" href="/account">My account</Link></nav>
    <section className="wrap" style={{ maxWidth: 720, padding: "56px 20px 100px" }}><div style={{ background: "#fff", borderRadius: 24, padding: "clamp(24px, 5vw, 44px)", boxShadow: "0 18px 60px rgba(27,45,37,.08)" }}>
      <span className="mini-label">PAYMENT VERIFIED · PICKUP SCHEDULING</span>
      <h1 style={{ margin: "14px 0", fontSize: "clamp(32px, 6vw, 48px)" }}>{checkingPayment ? "Verifying your payment…" : reserved || existingLabel ? "Your pickup is scheduled." : payment?.confirmed ? "Choose your pickup windows." : "Payment confirmation pending"}</h1>
      {checkingPayment ? <p>We’re confirming your payment with Square. Keep this page open for a moment.</p> :
        !payment?.confirmed ? <><p>{payment?.error || "We could not verify a completed payment yet. Please do not pay again."}</p><p>Check your WashMate account or contact washmate56@gmail.com with your checkout details.</p></> :
        existingLabel || reserved ? <><p>Your pickup window is confirmed. Your order is now ready for WashMate dispatch.</p>{existingLabel && <p><strong>Preferred:</strong> {existingLabel}</p>}{payment?.backupPickupOption?.windowStart && <p><strong>Second choice:</strong> {payment.backupPickupOption.pickupDate} · {formatTime(payment.backupPickupOption.windowStart)}–{formatTime(payment.backupPickupOption.windowEnd ?? "")} CT</p>}<p>Order reference: #{payment.orderNumber ?? "—"}</p><p>A confirmation will also be available in your WashMate account.</p></> :
        <><p>Thank you for your payment. Choose your preferred pickup window and a different backup window within the next 7 days. All times are Central Time. For service farther in the future, recurring service plans will be required.</p>
          <div style={{ marginTop: 18, padding: 16, borderRadius: 12, border: "1px solid #d8c69b", background: "#fffaf0" }}>
            <span className="mini-label">WASHMATE LAUNCH-PERIOD SCHEDULING NOTICE</span>
            <p style={{ margin: "8px 0 0", color: "#594a2d", fontSize: 13, lineHeight: 1.65 }}>WashMate is a new service and is still recruiting and training local washers. If washer availability is limited, your first order may take longer than usual. Each paid order will be completed within a maximum of 14 calendar days after payment confirmation. The 7-day rule above is only the time allowed to choose your pickup date; it is not a 7-day payment delay or automatic cancellation.</p>
            <label style={{ display: "flex", alignItems: "flex-start", gap: 10, marginTop: 12, color: "#3f5948", fontSize: 13, lineHeight: 1.5 }}>
              <input type="checkbox" checked={launchTermsAccepted} onChange={(event) => setLaunchTermsAccepted(event.target.checked)} style={{ marginTop: 3 }} />
              <span><strong>I understand and agree to continue.</strong> I acknowledge the possible launch-period delay and the 14-calendar-day maximum completion period.</span>
            </label>
          </div>
          <label className="form-field" style={{ maxWidth: 280, marginTop: 22 }}><span>PICKUP DATE</span><input type="date" value={date} min={centralDateString()} max={(() => { const max = new Date(centralDateString() + "T00:00:00.000Z"); max.setUTCDate(max.getUTCDate() + 7); return max.toISOString().slice(0, 10); })()} onChange={(e) => setDate(e.target.value)} /></label>
          {loadingWindows ? <p role="status">Checking available times…</p> : availabilityError ? <p role="alert">{availabilityError}</p> :
            <div style={{ marginTop: 18 }}>
            <strong>1. Preferred pickup window</strong>
            <div className="service-choice-grid" style={{ marginTop: 10 }}>{windows.map((slot) => <label key={slot.start} className={selected === slot.start && slot.available ? "choice-card choice-selected" : "choice-card"} style={{ opacity: slot.available ? 1 : .5 }}>
              <input type="radio" name="preferredPickupWindow" value={slot.start} checked={selected === slot.start} disabled={!slot.available} onChange={() => { setSelected(slot.start); if (selectedBackup === slot.start) setSelectedBackup(""); }} /><span className="choice-radio" /><span className="choice-label">{formatTime(slot.start)}–{formatTime(slot.end)} · {slot.available ? `${slot.remaining} spots left` : "Full or unavailable"}</span>
            </label>)}</div>
          <div style={{ marginTop: 22 }}>
            <strong>2. Second-choice pickup window</strong>
            <p style={{ color: "#69756d", fontSize: 12, margin: "6px 0 0" }}>Choose a different available window on the same date. We’ll use this as your backup if your preferred window needs manual review.</p>
            <div className="service-choice-grid" style={{ marginTop: 10 }}>{windows.filter((slot) => slot.start !== selected).map((slot) => <label key={slot.start} className={selectedBackup === slot.start && slot.available ? "choice-card choice-selected" : "choice-card"} style={{ opacity: slot.available ? 1 : .5 }}>
              <input type="radio" name="backupPickupWindow" value={slot.start} checked={selectedBackup === slot.start} disabled={!slot.available} onChange={() => setSelectedBackup(slot.start)} /><span className="choice-radio" /><span className="choice-label">{formatTime(slot.start)}–{formatTime(slot.end)} · {slot.available ? `${slot.remaining} spots left` : "Full or unavailable"}</span>
            </label>)}</div>
          </div></div>}
          {windows.length > 0 && windows.every((w) => !w.available) && <p>No times remain on this date. Choose another date; your payment remains recorded and you will not be charged again.</p>}
          {error && <p role="alert" style={{ color: "#8f3028", marginTop: 14 }}>{error}</p>}
          <button className="button button-dark" type="button" disabled={!selected || !selectedBackup || !launchTermsAccepted || saving || loadingWindows} onClick={reservePickup} style={{ marginTop: 22 }}>{saving ? "Reserving pickup…" : "Confirm pickup time →"}</button>
        </>}
      <div style={{ marginTop: 28 }}><Link className="button button-light" href="/account">Go to my account</Link></div>
    </div></section>
  </main>;
}
