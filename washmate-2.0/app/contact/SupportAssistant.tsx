"use client";

import { FormEvent, useState } from "react";

type ChatMessage = { role: "user" | "assistant"; text: string; source?: string };

export default function SupportAssistant() {
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([
    { role: "assistant", text: "Hi! I can guide you through account recovery, pickups, receipts, billing questions, and complaints. Refunds always go to a WashMate staff member for review." },
  ]);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = question.trim();
    if (!value || busy) return;
    setMessages(current => [...current, { role:"user", text:value }]);
    setQuestion(""); setBusy(true);
    try {
      const response = await fetch("/api/support/assistant", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({message:value}) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "The assistant is unavailable.");
      setMessages(current => [...current, { role:"assistant", text:data.answer, source:data.assistant }]);
    } catch (error) {
      setMessages(current => [...current, { role:"assistant", text:error instanceof Error ? error.message : "Please use the support form below or email WashMate." }]);
    } finally { setBusy(false); }
  }
  return <section className="dispatch-panel" style={{marginBottom:28}}>
    <span className="mini-label">WASHMATE HELP ASSISTANT</span><h2>What can we help with?</h2>
    <div aria-live="polite" style={{display:"grid",gap:12,maxHeight:300,overflowY:"auto",padding:"12px 0"}}>
      {messages.map((item,index)=><div key={index} style={{justifySelf:item.role==="user"?"end":"start",maxWidth:"90%",background:item.role==="user"?"#e8f1eb":"#f4f7f4",borderRadius:14,padding:"12px 15px",whiteSpace:"pre-wrap"}}>
        <small style={{display:"block",fontWeight:700,marginBottom:4}}>{item.role==="user"?"You":item.source==="ai"?"WashMate AI assistant":"WashMate guided support"}</small>{item.text}
      </div>)}
    </div>
    <form onSubmit={submit} style={{display:"flex",gap:10,flexWrap:"wrap"}}>
      <input aria-label="Ask WashMate support" value={question} onChange={e=>setQuestion(e.target.value)} maxLength={3000} placeholder="Ask a question…" style={{flex:"1 1 240px",minWidth:0}} />
      <button className="button button-dark" disabled={busy || !question.trim()}>{busy?"Thinking…":"Ask →"}</button>
    </form>
    <small className="dispatch-help">The assistant cannot access accounts, change orders, or approve or issue refunds. Human staff review all refund requests.</small>
  </section>;
}
