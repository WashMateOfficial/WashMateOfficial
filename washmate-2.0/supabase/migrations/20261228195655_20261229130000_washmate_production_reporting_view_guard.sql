-- Keep production reporting views safe even if a payment was misclassified
-- independently from its linked order.
create or replace view public.wm_production_orders as
select o.*
from public.orders o
where o.is_test = false
  and not exists (
    select 1 from public.payments p
    where p.order_id = o.id and p.is_test = true
  );
