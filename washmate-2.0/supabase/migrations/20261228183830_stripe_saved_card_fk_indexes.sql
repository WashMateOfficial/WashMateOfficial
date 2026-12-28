-- Cover foreign keys used by the saved-card authorization and checkout lookup paths.
create index if not exists stripe_payment_authorizations_customer_id_idx
  on public.stripe_payment_authorizations(customer_id);
create index if not exists stripe_payment_authorizations_payment_id_idx
  on public.stripe_payment_authorizations(payment_id);
create index if not exists stripe_payment_authorizations_payment_method_id_idx
  on public.stripe_payment_authorizations(stripe_payment_method_id);
create index if not exists payment_checkout_sessions_customer_id_idx
  on public.payment_checkout_sessions(customer_id);
