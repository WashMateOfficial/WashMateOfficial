import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "../../../lib/supabase/server";

export const dynamic = "force-dynamic";

type Ticket = { id:string; ticket_number:number; category:string; subject:string; status:string; created_at:string; last_message_at:string };
type Message = { id:string; ticket_id:string; sender_type:string; body:string; is_internal:boolean; created_at:string };

export default async function CustomerSupportPage() {
  const supabase=await createClient();
  const {data:{user}}=await supabase.auth.getUser();
  if(!user) redirect("/auth?next=/account/support");
  const {data}=await supabase.from("support_tickets").select("id,ticket_number,category,subject,status,created_at,last_message_at").eq("customer_id",user.id).order("last_message_at",{ascending:false}).limit(100);
  const tickets=(data??[]) as Ticket[];
  const ids=tickets.map(t=>t.id);
  const {data:messages}=ids.length?await supabase.from("support_messages").select("id,ticket_id,sender_type,body,is_internal,created_at").in("ticket_id",ids).eq("is_internal",false).order("created_at",{ascending:true}):{data:[] as Message[]};
  const grouped=new Map<string,Message[]>();
  for(const m of (messages??[]) as Message[]){grouped.set(m.ticket_id,[...(grouped.get(m.ticket_id)??[]),m]);}
  return <main className="booking-page">
    <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><Link className="booking-back" href="/account">← My account</Link></nav>
    <section className="booking-page-intro wrap"><span className="eyebrow"><span className="eyebrow-dot"/> CUSTOMER SUPPORT</span><h1>Your support <em>tickets.</em></h1><p>Review messages and updates from WashMate support.</p></section>
    <section className="dispatch-content wrap">
      <div className="dispatch-panel"><div className="dispatch-panel-heading"><h2>Support history</h2><span className="dispatch-count">{tickets.length} tickets</span></div>
      {tickets.length===0?<div className="dispatch-empty">You have not submitted a support request yet.<p><Link href="/help">Contact WashMate support →</Link></p></div>:tickets.map(ticket=><article className="dispatch-claimed-order" key={ticket.id} style={{display:"block"}}>
        <div style={{display:"flex",justifyContent:"space-between",gap:12,flexWrap:"wrap"}}><strong>Ticket #{ticket.ticket_number} · {ticket.subject}</strong><span className="dispatch-count">{ticket.status.replaceAll("_"," ")}</span></div>
        <small>{ticket.category} · Opened {new Date(ticket.created_at).toLocaleString()}</small>
        {(grouped.get(ticket.id)??[]).map(m=><div key={m.id} style={{marginTop:12,padding:12,borderRadius:12,background:m.sender_type==="customer"?"#f4f7f4":"#e8f1eb"}}><strong>{m.sender_type==="customer"?"You":m.sender_type==="assistant"?"WashMate assistant":m.sender_type==="system"?"WashMate update":"WashMate support"}</strong><p style={{whiteSpace:"pre-wrap"}}>{m.body}</p><small>{new Date(m.created_at).toLocaleString()}</small></div>)}
      </article>)}</div>
      <Link className="button button-dark" href="/help">Create a support request →</Link>
    </section>
  </main>;
}
