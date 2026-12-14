-- Each worker pass expires stale leases per organization (`<status>='sending' AND lease_until<now()`, leased-outbox.ts).
CREATE INDEX production_outbox_sending ON app.production_outbox(organization_id, lease_until) WHERE status = 'sending';
CREATE INDEX user_alerts_sending ON app.user_alerts(organization_id, lease_until) WHERE email_status = 'sending';
CREATE INDEX bug_reports_sending ON app.bug_reports(organization_id, lease_until) WHERE email_status = 'sending';
CREATE INDEX organization_invitations_sending ON app.organization_invitations(organization_id, lease_until) WHERE delivery_status = 'sending';
