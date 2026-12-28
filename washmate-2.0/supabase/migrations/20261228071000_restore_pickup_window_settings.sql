-- Restore the singleton configuration row required by customer booking.
-- The original migration seeds this row; if it is deleted, both availability
-- lookup and order reservation reject every new booking.
INSERT INTO public.pickup_window_settings (singleton)
VALUES (true)
ON CONFLICT (singleton) DO NOTHING;
