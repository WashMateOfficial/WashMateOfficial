"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

type Status = { connected: boolean; status: string; connectedAt: string | null; tokenExpiresAt: string | null };
type Earning = { orderId: string; orderNumber: number; customerLabel: string; status: string; createdAt: string; serviceShareCents: number; distanceFeeCents: number; grossWasherShareCents: number; processingFeeCents: number | null; sellerProceedsCents: number | null; paymentStatus: string; paid: boolean };

async function getJson<T>(url: string): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, { cache: "no-store", signal: controller.signal });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = typeof data?.error === "string" ? data.error : `Request failed (${response.status}).`;
      throw new Error(message);
    }
    return data as T;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("This request is taking too long. Check your connection and try again.");
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

function errorText(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export default function WasherPayoutsPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [earnings, setEarnings] = useState<Earning[]>([]);
  const [statusLoading, setStatusLoading] = useState(true);
  const [earningsLoading, setEarningsLoading] = useState(true);
  const [statusError, setStatusError] = useState("");
  const [earningsError, setEarningsError] = useState("");
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");

  const refreshStatus = useCallback(async () => {
    setStatusLoading(true);
    setStatusError("");
    try {
      setStatus(await getJson<Status>("/api/square/connect/status"));
    } catch (error) {
      setStatusError(errorText(error, "Could not load your Square connection."));
    } finally {
      setStatusLoading(false);
    }
  }, []);

  const refreshEarnings = useCallback(async () => {
    setEarningsLoading(true);
    setEarningsError("");
    try {
      const data = await getJson<{ orders?: Earning[] }>("/api/washer/earnings");
      setEarnings(Array.isArray(data.orders) ? data.orders : []);
    } catch (error) {
      setEarningsError(errorText(error, "Could not load your order earnings."));
    } finally {
      setEarningsLoading(false);
    }
  }, []);

  const refresh = useCallback(() => {
    void refreshStatus();
    void refreshEarnings();
  }, [refreshStatus, refreshEarnings]);

  useEffect(() => { refresh(); }, [refresh]);

  async function connect() {
    setWorking(true);
    setMessage("");
    try {
      const response = await fetch("/api/square/connect/start", { method: "POST", cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = typeof data?.error === "string" ? data.error : `Request failed (${response.status}).`;
        throw new Error(message);
      }
      if (!data.authorizationUrl) throw new Error("Square did not return an authorization link. Please try again.");
      window.location.assign(data.authorizationUrl);
    } catch (error) {
      setMessage(errorText(error, "Square connection could not start."));
      setWorking(false);
    }
  }

  async function disconnect() {
    if (!window.confirm("Disconnect your Square seller account? WashMate will stop assigning new paid orders to you until you reconnect.")) return;
    setWorking(true);
    setMessage("");
    try {
      const response = await fetch("/api/square/connect/disconnect", { method: "POST" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || "Square could not be disconnected.");
      await refreshStatus();
      setMessage("Square seller connection revoked. You will not receive new paid assignments.");
    } catch (error) {
      setMessage(errorText(error, "Square could not be disconnected."));
    } finally {
      setWorking(false);
    }
  }

  return (
    <main className="booking-page">
      <nav className="nav wrap">
        <Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link>
        <Link className="booking-back" href="/account">My account</Link>
      </nav>
      <section className="wrap" style={{ maxWidth: 720, padding: "56px 20px 100px" }}>
        <span className="mini-label">WASHER PAYMENTS</span>
        <h1 style={{ fontSize: "clamp(34px, 6vw, 52px)", margin: "12px 0" }}>Square seller connection</h1>
        <p style={{ color: "#637168", lineHeight: 1.6 }}>Connect the Square account where you receive payment for WashMate orders. Square sends your seller proceeds to your Square balance and pays out according to your Square settlement schedule.</p>

        <section style={{ marginTop: 24, padding: 24, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
          {statusLoading ? <p role="status">Checking your Square connection…</p> : statusError ? (
            <div role="alert">
              <strong>We couldn’t check your Square connection.</strong>
              <p style={{ color: "#8f3028", fontSize: 13 }}>{statusError}</p>
              <button className="button button-light" type="button" onClick={() => void refreshStatus()}>Try again</button>
            </div>
          ) : status?.connected ? <>
            <strong style={{ color: "#286543" }}>Square connected</strong>
            <p style={{ color: "#637168", fontSize: 13 }}>Connected {status.connectedAt ? new Date(status.connectedAt).toLocaleDateString() : ""}. Access tokens are stored encrypted and renewed by WashMate when needed.</p>
            <button className="button button-light" type="button" disabled={working} onClick={() => void disconnect()}>Disconnect Square</button>
          </> : <>
            <strong>Square is not connected</strong>
            <p style={{ color: "#637168", fontSize: 13 }}>You must authorize WashMate to process payments on your behalf before you can receive new assignments.</p>
            <button className="button button-dark" type="button" disabled={working} onClick={() => void connect()}>{working ? "Connecting…" : "Connect Square"} <span>→</span></button>
          </>}
          {status && !status.connected && status.status === "reauthorization_required" && <p role="alert" style={{ color: "#8f3028" }}>Your Square authorization needs to be renewed. Reconnect to receive new orders.</p>}
          {message && <p role="status" style={{ marginTop: 14, color: "#52685a" }}>{message}</p>}
        </section>

        <section style={{ marginTop: 28, padding: 24, border: "1px solid #d8e3d9", borderRadius: 18, background: "#fff" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <h2 style={{ margin: "0 0 14px" }}>Recent order earnings</h2>
            <button className="button button-light" type="button" disabled={earningsLoading} onClick={() => void refreshEarnings()}>Refresh</button>
          </div>
          {earningsLoading ? <p role="status" style={{ color: "#637168", fontSize: 13 }}>Loading your recent earnings…</p> : earningsError ? (
            <div role="alert">
              <p style={{ color: "#8f3028", fontSize: 13 }}>{earningsError}</p>
              <button className="button button-light" type="button" onClick={() => void refreshEarnings()}>Try again</button>
            </div>
          ) : earnings.length === 0 ? <p style={{ color: "#637168", fontSize: 13 }}>No washer-assigned orders yet. Eligible orders will appear here.</p> : (
            <div style={{ display: "grid", gap: 14 }}>
              {earnings.map((item) => <div key={item.orderId} style={{ borderTop: "1px solid #edf0ec", paddingTop: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                  <strong>Order #{item.orderNumber} · {item.customerLabel}</strong><span style={{ color: "#637168", fontSize: 12 }}>{item.status.replaceAll("_", " ")}</span>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "5px 12px", marginTop: 9, fontSize: 13 }}>
                  <span>Washer service share</span><strong>{"$" + (item.serviceShareCents / 100).toFixed(2)}</strong>
                  <span>Pickup/delivery payment</span><strong>{"$" + (item.distanceFeeCents / 100).toFixed(2)}</strong>
                  <span>Square processing fee</span><strong>{item.processingFeeCents === null ? "Pending" : "-$" + (item.processingFeeCents / 100).toFixed(2)}</strong>
                  <span>Estimated seller proceeds</span><strong>{item.sellerProceedsCents === null ? "Pending payment" : "$" + (item.sellerProceedsCents / 100).toFixed(2)}</strong>
                </div>
              </div>)}
            </div>
          )}
        </section>
        <p style={{ marginTop: 20, color: "#78857d", fontSize: 12, lineHeight: 1.6 }}>Washer compensation is $27 for each standard bag, including additional bags in the same order, plus one $5.99 pickup/delivery payment per order. Square processing fees are recorded separately; actual seller proceeds may vary from the target and are shown for reconciliation. Tips are assigned to the washer. This page does not promise instant bank transfers.</p>
      </section>
    </main>
  );
}
