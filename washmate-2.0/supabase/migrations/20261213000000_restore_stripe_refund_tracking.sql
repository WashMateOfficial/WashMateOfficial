-- Add Stripe refund tracking without removing Square refund history.
alter table public.refund_requests
  add column if not exists stripe_refund_id text;

create unique index if not exists refund_requests_stripe_refund_id_uidx
  on public.refund_requests (stripe_refund_id)
  where stripe_refund_id is not null;

comment on column public.refund_requests.stripe_refund_id is
  'Stripe refund identifier for refunds issued against Stripe payments; Square identifiers remain preserved separately.';
