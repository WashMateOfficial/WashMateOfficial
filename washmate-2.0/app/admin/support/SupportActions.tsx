"use client";

import { FormEvent, useState } from "react";

export function RefundActions({ id, status, providerRefundId }: { id: string; status: string; providerRefundId: string | null }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function act(decision: "approve" | "reject") {
    const notes = window.prompt(decision === "approve" ? "Review notes (optional):" : "Reason for rejecting this request:");
    if (notes === null) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/admin/refunds/${id}/review`, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({decision,notes}) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Could not save review.");
      setMessage(decision === "approve" ? "Approved. Refund is still not issued." : "Rejected.");
      window.location.reload();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Request failed."); }
    finally { setBusy(false); }
  }
  async function issue() {
    if (!window.confirm("Issue this previously approved refund to the customer's original payment method? This action sends money and cannot be treated as a draft.")) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/admin/refunds/${id}/issue`, { method:"POST" });
      const data = await response.json();
      if (response.status === 202) {
        setMessage(data.error ?? data.warning ?? "Stripe accepted the refund; WashMate needs a manual reconciliation check.");
        return;
      }
      if (!response.ok) throw new Error(data.error ?? "Could not issue refund.");
      setMessage(`Refund submitted: ${data.status}`);
      window.location.reload();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Request failed."); }
    finally { setBusy(false); }
  }
  return <div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center"}}>
    {status === "pending_review" && <><button className="button button-dark" disabled={busy} onClick={()=>act("approve")}>Review & approve</button><button className="button button-light" disabled={busy} onClick={()=>act("reject")}>Reject</button></>}
    {(status === "approved" || (status === "failed" && !providerRefundId)) && <button className="button button-dark" disabled={busy} onClick={issue}>{status === "approved" ? "Issue approved refund" : "Retry refund submission"}</button>}
    {providerRefundId && <small>Provider refund ID: {providerRefundId}</small>}
    {message && <small role="status">{message}</small>}
  </div>;
}

export function TicketReply({ id }: { id: string }) {
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState("in_review");
  const [internal, setInternal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setNotice("");
    try {
      const response = await fetch(`/api/admin/support/${id}/reply`, {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({message,status,internal})});
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Could not save reply.");
      setNotice("Saved."); setMessage(""); window.location.reload();
    } catch (error) { setNotice(error instanceof Error ? error.message : "Request failed."); }
    finally { setBusy(false); }
  }
  return <form onSubmit={submit} style={{display:"grid",gap:10,marginTop:14}}>
    <textarea required maxLength={10000} value={message} onChange={e=>setMessage(e.target.value)} rows={3} placeholder="Reply to the customer or add an internal note…" />
    <div style={{display:"flex",gap:10,flexWrap:"wrap",alignItems:"center"}}>
      <select value={status} onChange={e=>setStatus(e.target.value)}><option value="in_review">In review</option><option value="awaiting_customer">Awaiting customer</option><option value="resolved">Resolved</option><option value="closed">Closed</option></select>
      <label><input type="checkbox" checked={internal} onChange={e=>setInternal(e.target.checked)} /> Internal note only</label>
      <button className="button button-dark" disabled={busy}>{busy ? "Saving…" : "Save reply"}</button>
    </div>
    {notice && <small role="status">{notice}</small>}
  </form>;
}
