-- Each organization may limit equipment check-out and return to one circle on
-- the map. All four columns are set together; null means no restriction.
ALTER TABLE app.organizations
 ADD COLUMN check_in_label text CHECK (char_length(btrim(check_in_label)) BETWEEN 1 AND 80),
 ADD COLUMN check_in_latitude double precision CHECK (check_in_latitude BETWEEN -90 AND 90),
 ADD COLUMN check_in_longitude double precision CHECK (check_in_longitude BETWEEN -180 AND 180),
 ADD COLUMN check_in_radius_meters integer CHECK (check_in_radius_meters BETWEEN 50 AND 20000),
 ADD CONSTRAINT organizations_check_in_complete CHECK (
   (check_in_label IS NULL AND check_in_latitude IS NULL AND check_in_longitude IS NULL AND check_in_radius_meters IS NULL)
   OR (check_in_label IS NOT NULL AND check_in_latitude IS NOT NULL AND check_in_longitude IS NOT NULL AND check_in_radius_meters IS NOT NULL));

-- The Agency at UF keeps the campus limit it had when the area was hard-coded:
-- 1,600 m around Weimer Hall.
UPDATE app.organizations
SET check_in_label='Weimer Hall', check_in_latitude=29.6478, check_in_longitude=-82.3473, check_in_radius_meters=1600
WHERE slug='agency-uf';
