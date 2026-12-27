create table if not exists public.washer_reviews (
 id uuid primary key default gen_random_uuid(),
 order_id uuid not null unique references public.orders(id) on delete restrict,
 customer_id uuid not null references auth.users(id) on delete restrict,
 provider_id uuid not null references auth.users(id) on delete restrict,
 rating smallint not null check (rating between 1 and 5),
 review_text text check (review_text is null or char_length(review_text) <= 2000),
 public_consent boolean not null default false,
 status text not null default 'pending' check (status in ('pending','approved','rejected')),
 admin_notes text,
 moderated_by uuid references auth.users(id) on delete restrict,
 moderated_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists washer_reviews_provider_status_created_idx
 on public.washer_reviews(provider_id,status,created_at desc);
create index if not exists washer_reviews_customer_created_idx
 on public.washer_reviews(customer_id,created_at desc);
alter table public.washer_reviews enable row level security;
revoke all on public.washer_reviews from public,anon,authenticated;
grant all on public.washer_reviews to service_role;
