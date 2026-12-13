-- Each required physical unit has its own name, e.g. Battery 1 and Battery 2.
ALTER TABLE app.inventory ADD COLUMN kit_components text[] NOT NULL DEFAULT '{}'
  CHECK (cardinality(kit_components) <= 30);
ALTER TABLE app.equipment_checkouts
  ADD COLUMN expected_components text[] NOT NULL DEFAULT '{}',
  ADD COLUMN missing_components text[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT missing_from_manifest CHECK (
    missing_components <@ expected_components AND
    (returned_at IS NOT NULL OR cardinality(missing_components)=0)
  );
