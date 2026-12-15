"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type Status = { connected: boolean; status: string; connectedAt: string | null; tokenExpiresAt: string | null };

export default function WasherPayoutsPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");

  async function refresh() {
    setLoading(true);
    try {
      const response = await fetch("/api/square/connect/status", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load connection status.");
      setStatus(data);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not load connection status.");
    } finally { setLoading(false); }
  }

  useEffect(() => { void refresh(); }, []);

  async function connect() {
    setWorking(true); setMessage("");
    try {
      const response = await fetch("/api/square/connect/start", { method: "POST" });
      const data = await response.json();
      if (!response.ok || !data.authorizationUrl) throw new Error(data.error || "Square connection could not start.");
      window.location.assign(data.authorizationUrl);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Square connection could not start.");
      setWorking(false);
    }
  }

  async function disconnect() {
    if (!window.confirm("Disconnect your Square seller account? WashMate will stop assigning new paid orders to you until you reconnect.")) return;
    setWorking(true); setMessage("");
    try {
      const response = await fetch("/api/square/connect/disconnect", { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Square could not be disconnected.");
      await refresh();
      setMessage("Square seller connection revoked. You will not receive new paid assignments.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Square could not be disconnected.");
    } finally { setWorking(false); }
  }

  return (
    <main className="booking-page">
      <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><Link className="booking-back" href="/account">My account</Link></nav>
      <section className="wrap" style={{ maxWidth: 720, padding: "56px 20px 100px" }}>
        <span className="mini-label">WASHER PAYMENTS</span>
        <h1 style={{ fontSize: "clamp(34px, 6vw, 52px)", margin: "12px 0" }}>Square seller connection</h1>
        <p style={{ color: "#637168", lineHeight: 1.6 }}>Connect the Square account where you receive payment for WashMate orders. Square sends your seller proceeds to your Square balance and pays out according to your Square settlement schedule.</p>
        <section style={{ marginTop: 24, padding: 24, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
          {loading ? <p>Checking your connection…</p> : status?.connected ? <>
            <strong style={{ color: "#286543" }}>Square connected</strong>
            <p style={{ color: "#637168", fontSize: 13 }}>Connected {status.connectedAt ? new Date(status.connectedAt).toLocaleDateString() : ""}. Access tokens are stored encrypted and renewed by WashMate when needed.</p>
            <button className="button button-light" type="button" disabled={working} onClick={() => void disconnect()}>Disconnect Square</button>
          </> : <>
            <strong>Square is not connected</strong>
            <p style={{ color: "#637168", fontSize: 13 }}>You must authorize WashMate to process payments on your behalf before you can receive new assignments.</p>
            <button className="button button-dark" type="button" disabled={working} onClick={() => void connect()}>{working ? "Connecting…" : "Connect Square" } <span>→</span></button>
          </>}
          {status && !status.connected && status.status === "reauthorization_required" && <p role="alert" style={{ color: "#8f3028" }}>Your Square authorization needs to be renewed. Reconnect to receive new orders.</p>}
          {message && <p role="status" style={{ marginTop: 14, color: "#52685a" }}>{message}</p>}
        </section>
        <p style={{ marginTop: 20, color: "#78857d", fontSize: 12, lineHeight: 1.6 }}>WashMate’s starting service commission is 20% of the laundry-service subtotal. Your gross service share is 80%, before Square processing fees, refunds, or adjustments. Tips are assigned to the washer. This page does not promise instant bank transfers.</p>
      </section>
    </main>
  );
}
