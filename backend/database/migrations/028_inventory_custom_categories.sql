-- Equipment categories are no longer a fixed list. The six built-in
-- categories stay as suggestions in the app, but members can name their own
-- (for example "Drones" or "Grip") when nothing fits.
ALTER TABLE app.inventory DROP CONSTRAINT inventory_category_check;
ALTER TABLE app.inventory ADD CONSTRAINT inventory_category_check
  CHECK (length(category) BETWEEN 1 AND 60 AND category = btrim(category));
