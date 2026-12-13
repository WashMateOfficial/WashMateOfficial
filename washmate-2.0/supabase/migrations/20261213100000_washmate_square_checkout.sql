-- Move new WashMate payments to Square while retaining historical Stripe identifiers.
-- Existing Stripe payment rows remain readable; all new checkout rows are explicitly marked Square.
alter table public.payments
  add column if not exists payment_provider text not null default 'stripe',
  add column if not exists square_payment_link_id text,
  add column if not exists square_order_id text,
  add column if not exists square_payment_id text;

alter table public.payments
  drop constraint if exists payments_payment_provider_check;
alter table public.payments
  add constraint payments_payment_provider_check
  check (payment_provider in ('stripe','square'));

create unique index if not exists payments_square_payment_link_id_uidx
  on public.payments(square_payment_link_id) where square_payment_link_id is not null;
create unique index if not exists payments_square_order_id_uidx
  on public.payments(square_order_id) where square_order_id is not null;
create unique index if not exists payments_square_payment_id_uidx
  on public.payments(square_payment_id) where square_payment_id is not null;

alter table public.payment_webhook_events
  alter column stripe_event_id drop not null,
  add column if not exists square_event_id text,
  add column if not exists provider text not null default 'stripe';

alter table public.payment_webhook_events
  drop constraint if exists payment_webhook_events_provider_check;
alter table public.payment_webhook_events
  add constraint payment_webhook_events_provider_check
  check (provider in ('stripe','square'));

create unique index if not exists payment_webhook_events_square_event_id_uidx
  on public.payment_webhook_events(square_event_id) where square_event_id is not null;

alter table public.washmate_receipts
  alter column stripe_event_id drop not null,
  alter column stripe_checkout_session_id drop not null,
  add column if not exists square_event_id text,
  add column if not exists square_payment_id text,
  add column if not exists square_order_id text;

alter table public.refund_requests
  add column if not exists square_refund_id text;

create unique index if not exists refund_requests_square_refund_id_uidx
  on public.refund_requests(square_refund_id) where square_refund_id is not null;

comment on column public.payments.payment_provider is
  'Payment processor for this payment. Historical rows default to Stripe; new WashMate checkout uses Square.';
comment on column public.payments.square_payment_link_id is
  'Square-hosted checkout payment link ID for this WashMate payment.';
comment on column public.payments.square_order_id is
  'Square Order ID associated with this WashMate payment.';
comment on column public.payments.square_payment_id is
  'Square Payment ID confirmed by a signed webhook.';
