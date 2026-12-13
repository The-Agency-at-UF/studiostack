ALTER TABLE app.equipment_checkouts
  ADD COLUMN return_photo_id uuid,
  ADD CONSTRAINT return_photo_org FOREIGN KEY (organization_id,return_photo_id)
    REFERENCES app.photo_uploads(organization_id,id),
  ADD CONSTRAINT evidence_requires_return CHECK (return_photo_id IS NULL OR returned_at IS NOT NULL),
  ADD CONSTRAINT evidence_per_return UNIQUE (organization_id,return_photo_id);
