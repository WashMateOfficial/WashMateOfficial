import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Redirect, Link } from "wouter";
import { ArrowLeft, Search, ShieldCheck, ShieldX, ClipboardList, MessageSquare } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useIncidentAccess } from "@/hooks/use-incidents";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

type Washer = {
  washerId: string; email: string; firstName?: string; lastName?: string;
  joinedAt: string; backgroundStatus?: string; status: "active" | "suspended";
  statusReason?: string; orderCount: number; completedOrders: number;
  completedOrderValue: string; paidEarningsCents: number; incidentCount: number;
};
type Detail = {
  washer: Washer & { phone?: string; businessName?: string; verifiedBankName?: string; verifiedAccountLast4?: string };
  orders: Array<{id:number;status:string;loadSize:string;totalFee:number;createdAt:string;payoutId:number|null}>;
  incidents: Array<{id:number;orderId:number;category:string;status:string;createdAt:string}>;
  payouts: Array<{id:number;amountCents:number;status:string;orderCount:number;createdAt:string;paidAt:string|null}>;
};
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: "include", ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message || "Request failed");
  return body as T;
}
const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

export default function AdminWashers() {
  const { isAuthenticated, isLoading } = useAuth();
  const access = useIncidentAccess();
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [tab, setTab] = useState<"washers" | "feedback">("washers");
  const [feedbackStatus, setFeedbackStatus] = useState("open");
  const washers = useQuery({ queryKey: ["/api/admin/washers"], queryFn: () => request<{washers: Washer[]}>("/api/admin/washers"), enabled: !!access.data?.isAdmin });
  const detail = useQuery({ queryKey: ["/api/admin/washers", selected], queryFn: () => request<Detail>(`/api/admin/washers/${selected}`), enabled: !!selected && !!access.data?.isAdmin });
  const feedback = useQuery({ queryKey: ["/api/admin/feedback", feedbackStatus], queryFn: () => request<{feedback:any[]}>(`/api/admin/feedback?status=${feedbackStatus}`), enabled: tab === "feedback" && !!access.data?.isAdmin });
  const statusChange = useMutation({
    mutationFn: (input: {washerId:string;status:"active"|"suspended";reason:string}) => request(`/api/admin/washers/${input.washerId}/status`, {method:"POST",body:JSON.stringify({status:input.status,reason:input.reason})}),
    onSuccess: () => { void client.invalidateQueries({queryKey:["/api/admin/washers"]}); void client.invalidateQueries({queryKey:["/api/admin/washers",selected]}); setReason(""); },
  });
  const resolve = useMutation({
    mutationFn: (input:{id:number;note:string}) => request(`/api/admin/feedback/${input.id}/resolve`,{method:"POST",body:JSON.stringify({note:input.note})}),
    onSuccess: () => void client.invalidateQueries({queryKey:["/api/admin/feedback"]}),
  });
  if (isLoading || access.isLoading) return <main className="max-w-5xl mx-auto p-8">Loading administrator access…</main>;
  if (!isAuthenticated) return <Redirect to="/" />;
  if (!access.data?.isAdmin) return <Redirect to="/washer" />;
  const visible = (washers.data?.washers ?? []).filter(w => `${w.firstName ?? ""} ${w.lastName ?? ""} ${w.email}`.toLowerCase().includes(search.toLowerCase()));
  return <main className="max-w-6xl mx-auto px-4 py-8 space-y-6">
    <Link href="/washer"><span className="inline-flex items-center gap-2 text-sm text-muted-foreground"><ArrowLeft className="h-4 w-4"/>Dashboard</span></Link>
    <header><h1 className="text-3xl font-display font-bold">Washer management</h1><p className="text-muted-foreground mt-1">Review washer accounts, work history, incidents, and customer feedback.</p></header>
    <div className="flex gap-2 border-b">
      <Button variant={tab==="washers"?"default":"outline"} onClick={()=>setTab("washers")}>Washer directory</Button>
      <Button variant={tab==="feedback"?"default":"outline"} onClick={()=>setTab("feedback")}><MessageSquare className="h-4 w-4 mr-2"/>Feedback queue</Button>
    </div>
    {tab==="washers" ? <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] gap-5">
      <section className="space-y-3">
        <div className="relative"><Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground"/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search washer name or email" className="w-full rounded-lg border bg-background pl-9 pr-3 py-2.5"/></div>
        {washers.isLoading && <p>Loading washers…</p>}
        {washers.error && <p role="alert" className="text-destructive">{(washers.error as Error).message}</p>}
        {visible.map(w=><button key={w.washerId} onClick={()=>setSelected(w.washerId)} className={`w-full text-left border rounded-xl p-4 hover:border-primary ${selected===w.washerId?"border-primary bg-primary/5":""}`}>
          <div className="flex justify-between gap-2"><strong>{w.firstName || w.lastName ? `${w.firstName??""} ${w.lastName??""}`.trim() : w.email}</strong><span className={w.status==="suspended"?"text-destructive":"text-emerald-600"}>{w.status}</span></div>
          <p className="text-sm text-muted-foreground">{w.email}</p>
          <p className="text-xs mt-2 text-muted-foreground">{w.completedOrders} completed · {w.orderCount} total · Background: {w.backgroundStatus ?? "not submitted"}</p>
        </button>)}
        {!washers.isLoading && visible.length===0 && <p className="text-sm text-muted-foreground">No washers match this search.</p>}
      </section>
      <section className="border rounded-2xl p-5 space-y-4 min-w-0">
        {!selected ? <p className="text-muted-foreground">Select a washer to review their profile and work history.</p> : detail.isLoading ? <p>Loading washer profile…</p> : detail.data ? <>
          <div><h2 className="text-xl font-bold">{detail.data.washer.firstName} {detail.data.washer.lastName}</h2><p className="text-sm text-muted-foreground">{detail.data.washer.email}</p><p className="text-sm mt-2">Status: <strong>{detail.data.washer.status}</strong> · Background check: <strong>{detail.data.washer.backgroundStatus ?? "not submitted"}</strong></p></div>
          <div className="grid grid-cols-2 gap-3 text-sm"><div className="rounded-lg bg-secondary/50 p-3"><p className="text-muted-foreground">Completed orders</p><strong className="text-xl">{detail.data.orders.filter(o=>o.status==="completed").length}</strong></div><div className="rounded-lg bg-secondary/50 p-3"><p className="text-muted-foreground">Paid earnings</p><strong className="text-xl">{money(detail.data.payouts.filter(p=>p.status==="paid").reduce((n,p)=>n+p.amountCents,0))}</strong></div></div>
          <div className="space-y-2"><h3 className="font-semibold">Account control</h3>{detail.data.washer.status==="active" ? <><Textarea value={reason} onChange={e=>setReason(e.target.value)} placeholder="Reason for suspension (required)" rows={2}/><Button variant="destructive" disabled={statusChange.isPending||reason.trim().length<5} onClick={()=>statusChange.mutate({washerId:selected,status:"suspended",reason:reason.trim()})}><ShieldX className="h-4 w-4 mr-2"/>Suspend washer</Button></> : <Button disabled={statusChange.isPending} onClick={()=>statusChange.mutate({washerId:selected,status:"active",reason:""})}><ShieldCheck className="h-4 w-4 mr-2"/>Reactivate washer</Button>}{statusChange.error&&<p role="alert" className="text-sm text-destructive">{(statusChange.error as Error).message}</p>}</div>
          <div><h3 className="font-semibold mb-2">Order history</h3><div className="max-h-64 overflow-auto divide-y">{detail.data.orders.map(o=><div key={o.id} className="py-2 text-sm flex justify-between gap-3"><span><Link href={`/orders/${o.id}`} className="text-primary underline">Order #{o.id}</Link> · {o.loadSize} · {o.status}<small className="block text-muted-foreground">{new Date(o.createdAt).toLocaleDateString()}</small></span><strong>${o.totalFee}</strong></div>)}</div></div>
          <div><h3 className="font-semibold mb-2">Incident history</h3>{detail.data.incidents.length?detail.data.incidents.map(i=><p key={i.id} className="text-sm py-1">Case #{i.id} · Order #{i.orderId} · {i.category} · {i.status}</p>):<p className="text-sm text-muted-foreground">No incident reports.</p>}</div>
        </>:<p className="text-muted-foreground">Washer details could not be loaded.</p>}
      </section>
    </div> : <section className="space-y-3">
      <div className="flex gap-2 items-center"><label htmlFor="feedback-status" className="text-sm">Queue:</label><select id="feedback-status" value={feedbackStatus} onChange={e=>setFeedbackStatus(e.target.value)} className="border rounded-lg bg-background p-2"><option value="open">Open</option><option value="resolved">Resolved</option><option value="all">All</option></select></div>
      {feedback.data?.feedback.map((f:any)=><FeedbackQueueItem key={f.id} item={f} onResolve={(note:string)=>resolve.mutate({id:f.id,note})}/>)}
      {!feedback.isLoading&&!feedback.data?.feedback.length&&<p className="text-sm text-muted-foreground">No feedback items in this queue.</p>}
      {resolve.error&&<p role="alert" className="text-destructive">{(resolve.error as Error).message}</p>}
    </section>}
  </main>;
}

function FeedbackQueueItem({item,onResolve}:{item:any;onResolve:(note:string)=>void}) {
  const [note,setNote]=useState("");
  return <article className="border rounded-xl p-4 space-y-2"><div className="flex flex-wrap justify-between gap-2"><strong className="capitalize">{item.kind.replace("_"," ")} · Order #{item.orderId}</strong><span className="text-xs text-muted-foreground">{item.status}</span></div><p className="text-sm whitespace-pre-wrap">{item.message}</p><p className="text-xs text-muted-foreground">{item.authorRole} · {item.authorEmail} · {new Date(item.createdAt).toLocaleString()}{item.rating? ` · ${item.rating}/5 stars`:""}</p>{item.status==="open"&&<div className="space-y-2"><Textarea value={note} onChange={e=>setNote(e.target.value)} placeholder="Admin resolution note" rows={2}/><Button size="sm" disabled={note.trim().length<3} onClick={()=>onResolve(note.trim())}><ClipboardList className="h-4 w-4 mr-2"/>Mark resolved</Button></div>}{item.adminNote&&<p className="text-sm text-muted-foreground">Admin note: {item.adminNote}</p>}</article>;
}
