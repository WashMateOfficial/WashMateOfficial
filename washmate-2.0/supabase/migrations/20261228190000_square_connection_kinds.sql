-- Distinguish WashMate's company merchant OAuth connection from any
-- historical or future washer-owned Square connections.
alter table public.square_seller_connections
  add column if not exists connection_kind text not null default 'washer'
  check (connection_kind in ('washer','washmate'));

update public.square_seller_connections sc
set connection_kind = 'washmate', updated_at = now()
from public.profiles p
where p.id = sc.provider_id and p.role = 'admin';

create unique index if not exists square_seller_connections_single_active_washmate_idx
  on public.square_seller_connections(connection_kind)
  where connection_kind = 'washmate' and connection_status = 'active';

create index if not exists square_seller_connections_kind_status_idx
  on public.square_seller_connections(connection_kind, connection_status);
