-- Preserve the legacy default for older payment paths; owner-operated checkout explicitly writes Square.
alter table public.payments alter column payment_provider set default 'stripe';
