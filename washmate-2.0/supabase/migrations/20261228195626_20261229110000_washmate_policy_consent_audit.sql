create table if not exists public.washmate_policy_consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  document_versions jsonb not null
    check (jsonb_typeof(document_versions) = 'object'),
  accepted_for text not null
    check (accepted_for in ('customer_order', 'washer_application')),
  acceptance_statement text not null,
  acceptance_method text not null default 'explicit_checkbox'
    check (acceptance_method = 'explicit_checkbox'),
  accepted_at timestamptz not null default now()
);

create index if not exists washmate_policy_consents_user_accepted_idx
  on public.washmate_policy_consents (user_id, accepted_at desc);

alter table public.washmate_policy_consents enable row level security;

-- The legacy provider_applications table previously allowed authenticated users
-- to insert directly. Applications now pass through the server route so the
-- policy-consent check cannot be bypassed through the Data API.
revoke insert, update, delete on public.provider_applications from public, anon, authenticated;
grant all on public.provider_applications to service_role;

-- Consent records are server-managed audit records; only trusted service-role code can access them.
revoke all on public.washmate_policy_consents from public, anon, authenticated;
grant all on public.washmate_policy_consents to service_role;
