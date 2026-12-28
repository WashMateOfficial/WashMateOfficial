"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

type SquareStatus = {
  connected: boolean;
  connectedByCurrentUser: boolean;
  status: string;
  merchantId: string | null;
  locationId: string | null;
  connectedAt: string | null;
  tokenExpiresAt: string | null;
  lastRefreshedAt: string | null;
};

export default function AdminSquarePage() {
  const [status, setStatus] = useState<SquareStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/square/connect/status", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Square connection status could not be loaded.");
      setStatus(data as SquareStatus);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Square connection status could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const reason = new URLSearchParams(window.location.search).get("connection");
    if (reason === "connected") setMessage("WashMate's Square merchant account is connected.");
    else if (reason) setMessage("Square authorization returned: " + reason.replaceAll("_", " ") + ".");
    if (reason) window.history.replaceState({}, "", window.location.pathname);
  }, [refresh]);

  async function connect() {
    setWorking(true);
    setError("");
    try {
      const response = await fetch("/api/square/connect/start", { method: "POST", cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.authorizationUrl) throw new Error(data.error || "Square authorization could not start.");
      window.location.assign(data.authorizationUrl);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Square authorization could not start.");
      setWorking(false);
    }
  }

  async function disconnect() {
    if (!window.confirm("Revoke WashMate's company Square connection? Customer checkout and refunds will stop until it is reconnected.")) return;
    setWorking(true);
    setError("");
    try {
      const response = await fetch("/api/square/connect/disconnect", { method: "POST" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Square connection could not be revoked.");
      await refresh();
      setMessage("WashMate's company Square connection has been revoked.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Square connection could not be revoked.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <main className="booking-page">
      <nav className="nav wrap">
        <Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link>
        <Link className="booking-back" href="/admin/dispatch">Operations</Link>
      </nav>
      <section className="wrap" style={{ maxWidth: 720, padding: "56px 20px 100px" }}>
        <span className="mini-label">ADMIN · COMPANY PAYMENTS</span>
        <h1 style={{ fontSize: "clamp(34px, 6vw, 52px)", margin: "12px 0" }}>WashMate Square merchant</h1>
        <p style={{ color: "#637168", lineHeight: 1.6 }}>
          This is the one Square account WashMate uses to collect customer payments and issue customer refunds.
          Washers do not connect Square or receive customer funds through Square.
        </p>
        <section style={{ marginTop: 24, padding: 24, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
          {loading ? <p role="status">Checking the company Square connection…</p> : error && !status ? (
            <div role="alert"><p>{error}</p><button className="button button-light" type="button" onClick={() => void refresh()}>Try again</button></div>
          ) : status?.connected ? <>
            <strong style={{ color: "#286543" }}>Company Square account connected</strong>
            <p style={{ color: "#637168", fontSize: 13 }}>Connected {status.connectedAt ? new Date(status.connectedAt).toLocaleString() : ""}.</p>
            <div style={{ display: "grid", gap: 8, marginTop: 16, fontSize: 13 }}>
              <div><strong>Merchant ID:</strong> <code>{status.merchantId}</code></div>
              <div><strong>Location ID:</strong> <code>{status.locationId}</code></div>
            </div>
            <p style={{ color: "#637168", fontSize: 12, lineHeight: 1.5 }}>
              Set Render preview variables SQUARE_PLATFORM_MERCHANT_ID and SQUARE_PLATFORM_LOCATION_ID to these exact values.
              Do not put access tokens in browser settings or client code.
            </p>
            <button className="button button-light" type="button" disabled={working} onClick={() => void refresh()}>Refresh status</button>
            {status.connectedByCurrentUser ? <button className="button button-light" style={{ marginLeft: 8 }} type="button" disabled={working} onClick={() => void disconnect()}>Revoke company connection</button> : <p style={{ color: "#637168", fontSize: 12 }}>This company connection belongs to another WashMate administrator. Do not create a second active connection.</p>}
          </> : <>
            <strong>Company Square account not connected</strong>
            <p style={{ color: "#637168", fontSize: 13 }}>Connect WashMate&apos;s own Square merchant account. Do not use a washer&apos;s personal Square account.</p>
            <button className="button button-dark" type="button" disabled={working} onClick={() => void connect()}>{working ? "Opening Square…" : "Connect WashMate Square"} <span>→</span></button>
          </>}
          {message && <p role="status" style={{ marginTop: 14, color: "#52685a" }}>{message}</p>}
          {error && status && <p role="alert" style={{ marginTop: 14, color: "#8f3028" }}>{error}</p>}
        </section>
      </section>
    </main>
  );
}
