-- 90-day retention for finished email delivery state. New OUT columns need a new function signature;
-- setup re-applies api-grants.ts right after migrations, restoring EXECUTE for the runtime role.
DROP FUNCTION app.purge_expired_rows();
CREATE FUNCTION app.purge_expired_rows(OUT deleted_photo_uploads integer, OUT deleted_join_code_attempts integer, OUT deleted_read_alerts integer,
  OUT deleted_production_deliveries integer, OUT cleared_bug_report_deliveries integer, OUT deleted_email_feedback integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- Abandoned uploads; staging objects expire through the bucket lifecycle rule.
  DELETE FROM app.photo_uploads p WHERE p.status = 'pending' AND p.expires_at < now() - interval '7 days' AND p.finalization_started_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM app.inventory i WHERE i.organization_id = p.organization_id AND i.photo_id = p.id);
  GET DIAGNOSTICS deleted_photo_uploads = ROW_COUNT;
  -- Join-code rate limiting only looks back one hour.
  DELETE FROM app.join_code_attempts WHERE attempted_at < now() - interval '7 days';
  GET DIAGNOSTICS deleted_join_code_attempts = ROW_COUNT;
  DELETE FROM app.user_alerts WHERE read_at < now() - interval '180 days' AND email_status NOT IN ('pending', 'sending');
  GET DIAGNOSTICS deleted_read_alerts = ROW_COUNT;
  -- Only finished deliveries; pending, sending and uncertain rows still await a worker or an operator retry.
  DELETE FROM app.production_outbox WHERE status IN ('sent', 'failed', 'skipped') AND created_at < now() - interval '90 days';
  GET DIAGNOSTICS deleted_production_deliveries = ROW_COUNT;
  -- Reports are the feedback inbox and stay; only the finished send's attempt correlation is dropped.
  UPDATE app.bug_reports SET send_attempt_id = NULL
    WHERE email_status IN ('skipped', 'sent', 'failed', 'suppressed') AND send_attempt_id IS NOT NULL AND created_at < now() - interval '90 days';
  GET DIAGNOSTICS cleared_bug_report_deliveries = ROW_COUNT;
  -- Suppressions reference their event, and an unfinished delivery may still be matched against its feedback.
  DELETE FROM app.email_feedback_events f WHERE f.created_at < now() - interval '90 days'
    AND NOT EXISTS (SELECT 1 FROM app.email_suppressions s WHERE s.event_id = f.id)
    AND NOT EXISTS (SELECT 1 FROM app.production_outbox o WHERE o.id = f.delivery_id AND o.status IN ('pending', 'sending', 'uncertain'))
    AND NOT EXISTS (SELECT 1 FROM app.user_alerts a WHERE a.id = f.delivery_id AND a.email_status IN ('pending', 'sending', 'uncertain'))
    AND NOT EXISTS (SELECT 1 FROM app.bug_reports b WHERE b.id = f.delivery_id AND b.email_status IN ('pending', 'sending', 'uncertain'))
    AND NOT EXISTS (SELECT 1 FROM app.organization_invitations i WHERE i.id = f.invitation_id AND i.delivery_status IN ('queued', 'sending', 'uncertain'));
  GET DIAGNOSTICS deleted_email_feedback = ROW_COUNT;
END $$;
REVOKE ALL ON FUNCTION app.purge_expired_rows() FROM PUBLIC;
