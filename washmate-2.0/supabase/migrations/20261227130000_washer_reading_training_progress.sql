-- Persist washer reading-course progress. This migration is additive and does not alter existing application or order records.
create table if not exists public.washer_training_slide_progress (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  training_version text not null,
  slide_id text not null check (slide_id in ('sorting','fabric-care','washing','drying-folding','quality-control','customer-care')),
  completed_at timestamptz not null default now(),
  unique (user_id, training_version, slide_id)
);

create index if not exists washer_training_slide_progress_user_version_idx
  on public.washer_training_slide_progress(user_id, training_version);

alter table public.washer_training_slide_progress enable row level security;
revoke all on public.washer_training_slide_progress from public, anon, authenticated;
grant all on public.washer_training_slide_progress to service_role;
