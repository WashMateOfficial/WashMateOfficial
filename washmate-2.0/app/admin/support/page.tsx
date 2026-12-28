import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "../../../lib/supabase/server";
import { createAdminClient } from "../../../lib/supabase/admin";
import { RefundActions, TicketReply } from "./SupportActions";

export const dynamic = "force-dynamic";

type Ticket={id:string;ticket_number:number;customer_id:string|null;customer_name:string;customer_email:string;order_reference:string|null;category:string;subject:string;status:string;priority:string;created_at:string};
type Message={id:string;ticket_id:string;sender_type:string;body:string;is_internal:boolean;created_at:string};
type Refund={id:string;ticket_id:string;order_id:string;customer_id:string;requested_amount_cents:number;reason:string;status:string;created_at:string;review_notes:string|null;square_refund_id:string|null;stripe_refund_id:string|null};

function money(cents:number){return new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(cents/100);}

export default async function AdminSupportPage(){
  const auth=await createClient();const {data:{user}}=await auth.auth.getUser();if(!user)redirect("/auth");
  const {data:profile}=await auth.from("profiles").select("role").eq("id",user.id).maybeSingle();if(profile?.role!=="admin")redirect("/account");
  const admin=createAdminClient();
  const [ticketResult,refundResult]=await Promise.all([
    admin.from("support_tickets").select("id,ticket_number,customer_id,customer_name,customer_email,order_reference,category,subject,status,priority,created_at").order("created_at",{ascending:false}).limit(200),
    admin.from("refund_requests").select("id,ticket_id,order_id,customer_id,requested_amount_cents,reason,status,created_at,review_notes,square_refund_id,stripe_refund_id").order("created_at",{ascending:false}).limit(200),
  ]);
  const tickets=(ticketResult.data??[]) as Ticket[];const refunds=(refundResult.data??[]) as Refund[];
  const ids=tickets.map(t=>t.id);
  const {data:messageData}=ids.length?await admin.from("support_messages").select("id,ticket_id,sender_type,body,is_internal,created_at").in("ticket_id",ids).order("created_at",{ascending:true}):{data:[] as Message[]};
  const messages=new Map<string,Message[]>();for(const m of (messageData??[]) as Message[])messages.set(m.ticket_id,[...(messages.get(m.ticket_id)??[]),m]);
  const ticketMap=new Map(tickets.map(t=>[t.id,t]));
  return <main className="booking-page">
    <nav className="nav wrap"><Link className="brand" href="/"><span className="brand-mark">w</span><span>WashMate</span></Link><div className="dispatch-nav-links"><Link className="booking-back" href="/admin/dispatch">Dispatch center</Link><Link className="booking-back" href="/account">My account</Link></div></nav>
    <section className="booking-page-intro wrap"><span className="eyebrow"><span className="eyebrow-dot"/> WASHMATE CUSTOMER CARE</span><h1>Support <em>inbox.</em></h1><p>Customer complaints, account issues, billing questions, and refund requests. AI cannot approve refunds.</p></section>
    <section className="dispatch-content wrap">
      <div className="dispatch-panel"><div className="dispatch-panel-heading"><h2>Refund review queue</h2><span className="dispatch-count">{refunds.filter(r=>r.status==="pending_review").length} awaiting review</span></div>
        {refunds.length===0?<p className="dispatch-empty">No refund requests yet.</p>:refunds.map(refund=>{const ticket=ticketMap.get(refund.ticket_id);return <article className="dispatch-claimed-order" key={refund.id} style={{display:"block"}}>
          <div style={{display:"flex",justifyContent:"space-between",gap:12,flexWrap:"wrap"}}><strong>{money(refund.requested_amount_cents)} · {ticket?.customer_name??refund.customer_id}</strong><span className="dispatch-count">{refund.status.replaceAll("_"," ")}</span></div>
          <small>{ticket?.customer_email} · Order {ticket?.order_reference??refund.order_id} · Ticket #{ticket?.ticket_number??"—"}</small><p>{refund.reason}</p>{refund.review_notes&&<small>Review notes: {refund.review_notes}</small>}
          <RefundActions id={refund.id} status={refund.status} providerRefundId={refund.stripe_refund_id??refund.square_refund_id}/>
        </article>;})}
      </div>
      <div className="dispatch-panel"><div className="dispatch-panel-heading"><h2>Customer support tickets</h2><span className="dispatch-count">{tickets.length} total</span></div>
        {ticketResult.error||refundResult.error?<p className="dispatch-notice">Some support records could not be loaded.</p>:null}
        {tickets.length===0?<p className="dispatch-empty">No support tickets have been submitted yet.</p>:tickets.map(ticket=><article className="dispatch-claimed-order" key={ticket.id} style={{display:"block"}}>
          <div style={{display:"flex",justifyContent:"space-between",gap:12,flexWrap:"wrap"}}><strong>#{ticket.ticket_number} · {ticket.subject}</strong><span className="dispatch-count">{ticket.status.replaceAll("_"," ")} · {ticket.priority}</span></div>
          <small>{ticket.customer_name} · {ticket.customer_email} · {ticket.category} · Order {ticket.order_reference??"—"}</small>
          {(messages.get(ticket.id)??[]).map(m=><div key={m.id} style={{marginTop:10,padding:12,borderRadius:10,background:m.is_internal?"#fff2df":m.sender_type==="customer"?"#f4f7f4":"#e8f1eb"}}><strong>{m.is_internal?"Internal note":m.sender_type==="customer"?"Customer":m.sender_type==="assistant"?"Assistant":m.sender_type==="system"?"System":"WashMate staff"}</strong><p style={{whiteSpace:"pre-wrap"}}>{m.body}</p><small>{new Date(m.created_at).toLocaleString()}</small></div>)}
          <TicketReply id={ticket.id}/>
        </article>)}
      </div>
    </section>
  </main>;
}
