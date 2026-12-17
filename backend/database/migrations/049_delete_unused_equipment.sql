-- Keep direct DELETE off the runtime role. Scope every lookup explicitly because
-- the function owner can bypass RLS. Lock before checking reservation edits.
CREATE FUNCTION app.delete_unused_equipment(item_id uuid, expected_version integer)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  org uuid := nullif(current_setting('app.organization_id', true), '')::uuid;
  current_version integer;
BEGIN
  SELECT version INTO current_version FROM app.inventory
    WHERE organization_id = org AND id = item_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  IF current_version IS DISTINCT FROM expected_version THEN RETURN 'stale'; END IF;

  -- An edit removes the old reservation_items rows but keeps their IDs in history.
  IF EXISTS (SELECT 1 FROM app.equipment_events
    WHERE organization_id = org AND kind = 'reservation_edited'
      AND (details #> '{before,equipmentIds}') ? item_id::text)
  THEN RETURN 'history'; END IF;

  -- Reservations, checkouts, reports and direct equipment events all have
  -- non-cascading foreign keys, including cancelled and completed records.
  DELETE FROM app.inventory WHERE organization_id = org AND id = item_id;
  RETURN 'deleted';
EXCEPTION WHEN foreign_key_violation THEN
  RETURN 'history';
END;
$$;
REVOKE ALL ON FUNCTION app.delete_unused_equipment(uuid, integer) FROM PUBLIC;
