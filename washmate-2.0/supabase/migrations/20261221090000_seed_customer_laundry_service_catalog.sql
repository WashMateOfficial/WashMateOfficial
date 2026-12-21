-- Seed the customer-facing laundry service directory.
-- Provider-specific offers remain separate in provider_services and are only public
-- when an approved washer activates an offer and its service ZIP coverage.
insert into public.services (name, description, active)
values
  ('Standard wash, dry & fold', 'Everyday clothing washed, dried, and neatly folded.', true),
  ('Mixed everyday laundry', 'A typical combination of everyday clothing and washable household fabrics.', true),
  ('Bedding & linens', 'Sheets, pillowcases, quilts, blankets, and household linens.', true),
  ('Bulky items & comforters', 'Oversized blankets, comforters, and items requiring larger-capacity equipment.', true),
  ('Delicate garment care', 'Garments requiring gentle handling or special wash instructions.', true),
  ('Special-care laundry', 'Stain concerns, unusual fabrics, and other requests requiring individual review.', true)
on conflict (name) do update
set description = excluded.description,
    active = excluded.active;
