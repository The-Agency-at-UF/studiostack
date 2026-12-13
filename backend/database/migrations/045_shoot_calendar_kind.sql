-- NULL retains the legacy interpretation for schedules with no recorded kind.
ALTER TABLE app.production_briefs ADD COLUMN shoot_all_day boolean;
ALTER TABLE app.production_brief_events ADD COLUMN shoot_all_day boolean;
