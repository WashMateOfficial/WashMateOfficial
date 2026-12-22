-- WashMate no longer uses Google Places address metadata.
-- Remove the legacy trigger/function without changing customer address records.
drop trigger if exists wm_clear_google_pickup_coordinates on public.orders;
drop function if exists private.wm_clear_google_pickup_coordinates();
