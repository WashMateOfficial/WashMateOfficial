import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageSquare, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";

type Entry = {id:number;kind:string;authorRole:string;message:string;rating:number|null;status:string;createdAt:string};
async function request<T>(url:string,init?:RequestInit):Promise<T>{const r=await fetch(url,{credentials:"include",...init,headers:{"Content-Type":"application/json",...(init?.headers??{})}});const b=await r.json().catch(()=>({}));if(!r.ok)throw new Error(b.message||"Could not save feedback");return b as T;}

export function OrderFeedback({orderId,status,washerId}:{orderId:number;status:string;washerId:string|null}) {
  const {user}=useAuth(); const client=useQueryClient();
  const [kind,setKind]=useState<"progress_note"|"feedback"|"complaint">("progress_note");
  const [message,setMessage]=useState(""); const [rating,setRating]=useState(5);
  const url=`/api/orders/${orderId}/feedback`;
  const list=useQuery({queryKey:[url],queryFn:()=>request<{feedback:Entry[]}>(url),refetchInterval:20_000});
  const save=useMutation({mutationFn:(submittedKind:"progress_note"|"feedback"|"complaint")=>request<Entry>(url,{method:"POST",body:JSON.stringify({kind:submittedKind,message:message.trim(),rating:submittedKind==="feedback"&&user?.role==="customer"?rating:null})}),onSuccess:()=>{setMessage("");void client.invalidateQueries({queryKey:[url]});}});
  const active=status!=="completed"; const isAssignedWasher=user?.role==="washer"&&washerId===user.id;
  const canProgress=isAssignedWasher&&active; const canReview=status==="completed"&&(user?.role==="customer"||isAssignedWasher);
  if(!washerId) return null;
  return <section className="mt-6 border rounded-2xl p-5 space-y-4">
    <h2 className="font-display text-lg font-bold flex items-center gap-2"><MessageSquare className="h-5 w-5"/>Order comments and feedback</h2>
    <div className="space-y-3">{list.data?.feedback.map(entry=><article key={entry.id} className="rounded-xl bg-secondary/40 p-3"><div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground"><span className="capitalize">{entry.authorRole} · {entry.kind.replace("_"," ")}</span><span>{new Date(entry.createdAt).toLocaleString()}</span></div>{entry.rating&&<p className="text-amber-500 text-sm mt-1">{"★".repeat(entry.rating)}{"☆".repeat(5-entry.rating)}</p>}<p className="whitespace-pre-wrap text-sm mt-2">{entry.message}</p></article>)}
    {!list.data?.feedback.length&&<p className="text-sm text-muted-foreground">No comments yet.</p>}</div>
    {canProgress&&<form className="space-y-2" onSubmit={e=>{e.preventDefault();save.mutate("progress_note");}}><p className="text-sm font-semibold">Washer update during service</p><Textarea value={message} onChange={e=>setMessage(e.target.value)} maxLength={4000} placeholder="Record a wash-process issue, delay, stain concern, or other update."/><Button disabled={save.isPending||!message.trim()}>{save.isPending?"Saving…":"Add service update"}</Button></form>}
    {canReview&&<form className="space-y-2 border-t pt-4" onSubmit={e=>{e.preventDefault();save.mutate(kind==="complaint"?"complaint":"feedback");}}><p className="text-sm font-semibold">Post-service response</p><select value={kind==="complaint"?"complaint":"feedback"} onChange={e=>setKind(e.target.value as "feedback"|"complaint")} className="w-full border rounded-lg p-2 bg-background"><option value="feedback">General feedback</option><option value="complaint">Complaint / issue</option></select>{user?.role==="customer"&&kind==="feedback"&&<div className="flex items-center gap-2" aria-label="Star rating">{[1,2,3,4,5].map(n=><button key={n} type="button" onClick={()=>setRating(n)} aria-label={`${n} stars`} className={n<=rating?"text-amber-500":"text-muted-foreground"}><Star className="h-5 w-5" fill={n<=rating?"currentColor":"none"}/></button>)}</div>}<Textarea value={message} onChange={e=>setMessage(e.target.value)} maxLength={4000} placeholder="Share feedback or describe a complaint."/><Button disabled={save.isPending||!message.trim()}>{save.isPending?"Submitting…":"Submit feedback"}</Button></form>}
    {save.error&&<p role="alert" className="text-sm text-destructive">{(save.error as Error).message}</p>}
    {list.error&&<p role="alert" className="text-sm text-destructive">{(list.error as Error).message}</p>}
  </section>;
}
