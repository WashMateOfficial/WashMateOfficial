revoke all on sequence public.support_tickets_ticket_number_seq from public, anon, authenticated;
grant usage, select on sequence public.support_tickets_ticket_number_seq to service_role;