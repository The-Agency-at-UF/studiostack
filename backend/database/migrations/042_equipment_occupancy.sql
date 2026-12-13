CREATE EXTENSION IF NOT EXISTS btree_gist;

-- NULL releases an allocation. The actual pickup can move its start earlier.
ALTER TABLE app.reservation_items ADD COLUMN occupancy tstzrange;
CREATE FUNCTION app.derive_equipment_occupancy() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  SELECT CASE WHEN r.status='confirmed' AND r.fulfillment_status <> 'returned'
    AND NOT EXISTS (
      SELECT 1 FROM app.equipment_checkouts c
      WHERE c.organization_id=NEW.organization_id AND c.reservation_id=NEW.reservation_id
        AND c.equipment_id=NEW.equipment_id AND c.returned_at IS NOT NULL
    )
    THEN tstzrange(least(r.starts_at,r.checked_out_at),r.ends_at,'[)') END
  INTO NEW.occupancy FROM app.reservations r
  WHERE r.organization_id=NEW.organization_id AND r.id=NEW.reservation_id
  FOR SHARE;
  RETURN NEW;
END $$;
CREATE TRIGGER derive_equipment_occupancy BEFORE INSERT OR UPDATE ON app.reservation_items
FOR EACH ROW EXECUTE FUNCTION app.derive_equipment_occupancy();

-- The runtime role has no direct UPDATE permission on reservation_items.
CREATE FUNCTION app.refresh_equipment_occupancy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE app.reservation_items SET occupancy=NULL
  WHERE organization_id=NEW.organization_id AND reservation_id=NEW.id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app.refresh_equipment_occupancy() FROM PUBLIC;
CREATE TRIGGER refresh_equipment_occupancy
AFTER UPDATE OF starts_at,ends_at,status,fulfillment_status,checked_out_at ON app.reservations
FOR EACH ROW EXECUTE FUNCTION app.refresh_equipment_occupancy();

-- Recompute through the same trigger. Conflicts abort the migration atomically.
UPDATE app.reservation_items SET occupancy=NULL;
ALTER TABLE app.reservation_items ADD CONSTRAINT equipment_booking_no_overlap
EXCLUDE USING gist (organization_id WITH =, equipment_id WITH =, occupancy WITH &&)
WHERE (occupancy IS NOT NULL) DEFERRABLE INITIALLY IMMEDIATE;
