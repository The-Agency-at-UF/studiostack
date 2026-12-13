ALTER TABLE app.production_briefs ADD CONSTRAINT shoot_dates_paired
CHECK ((shoot_starts_at IS NULL) = (shoot_ends_at IS NULL));

ALTER TABLE app.equipment_events DROP CONSTRAINT equipment_events_kind_check,
ADD CONSTRAINT equipment_events_kind_check CHECK (kind IN (
  'reservation_edited','checked_out','returned','report_created','report_updated',
  'report_comment','item_condition_updated','reservation_cancelled','equipment_status_changed'
));
ALTER TABLE app.production_brief_events DROP CONSTRAINT production_brief_events_kind_check,
ADD CONSTRAINT production_brief_events_kind_check CHECK (kind IN (
  'created','saved','submitted','approved','changes_requested','denied','scheduled','withdrawn',
  'reopened','commented','crew_assigned','attachment_added','attachment_removed','dates_proposed','brief_deleted'
));
