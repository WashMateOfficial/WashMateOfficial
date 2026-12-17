-- Harden legacy checkout SECURITY DEFINER RPCs by removing writable schemas from search_path.
-- Both functions schema-qualify application tables and auth.role(); built-ins resolve through pg_catalog.

alter function public.wm_attach_checkout_session(uuid, text, uuid) set search_path = '';
alter function public.wm_create_checkout_order(uuid, text, integer, text, jsonb, jsonb, double precision, double precision, text, text, boolean, boolean) set search_path = '';
