-- Launch-readiness: add indexes for foreign keys flagged by the Supabase advisor.
-- Staging first; production rollout must be separately reviewed and scheduled.

create index if not exists idx_customer_receipts_customer_id on public.customer_receipts (customer_id);
create index if not exists idx_orders_customer_id on public.orders (customer_id);
create index if not exists idx_payments_order_id on public.payments (order_id);
create index if not exists idx_pickup_window_holds_customer_id on public.pickup_window_holds (customer_id);
create index if not exists idx_refund_requests_customer_id on public.refund_requests (customer_id);
create index if not exists idx_refund_requests_order_id on public.refund_requests (order_id);
create index if not exists idx_refund_requests_reviewed_by on public.refund_requests (reviewed_by);
create index if not exists idx_refund_requests_ticket_id on public.refund_requests (ticket_id);
create index if not exists idx_square_checkout_sessions_customer_id on public.square_checkout_sessions (customer_id);
create index if not exists idx_square_commission_audit_changed_by on public.square_commission_audit (changed_by);
create index if not exists idx_square_commission_settings_updated_by on public.square_commission_settings (updated_by);
create index if not exists idx_square_disputes_order_id on public.square_disputes (order_id);
create index if not exists idx_square_oauth_states_provider_id on public.square_oauth_states (provider_id);
create index if not exists idx_square_refunds_order_id on public.square_refunds (order_id);
create index if not exists idx_square_refunds_refund_request_id on public.square_refunds (refund_request_id);
create index if not exists idx_support_messages_sender_id on public.support_messages (sender_id);
create index if not exists idx_support_tickets_order_id on public.support_tickets (order_id);
create index if not exists idx_washmate_receipts_customer_id on public.washmate_receipts (customer_id);
