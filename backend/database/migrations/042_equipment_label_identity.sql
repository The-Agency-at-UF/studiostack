-- Fail closed on existing collisions. Never renumber a physical tag automatically.
CREATE UNIQUE INDEX inventory_org_code_normalized
  ON app.inventory (organization_id, upper(equipment_code COLLATE "C"));
