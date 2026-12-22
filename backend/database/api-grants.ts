import type { DatabaseEnvironment } from './config'

/** Maintenance-only SQL; neither HTTP requests nor runtime ever grant privileges.
 * Starts from no privileges, so a grant removed here is also removed from the role.
 * Revoking a table privilege drops its column privileges too. Runs in one
 * transaction, so the role is never seen without its grants.
 */
export function databaseApiGrants(environment: DatabaseEnvironment) {
  if (!['dev', 'prod'].includes(environment)) throw new Error('Explicit database environment required')
  const role = `"studiostack_${environment}_app"`
  return `
    ALTER ROLE ${role} CONNECTION LIMIT 12;
    REVOKE ALL ON ALL TABLES IN SCHEMA app FROM ${role};
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA app FROM ${role};
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM ${role};
    REVOKE ALL ON SCHEMA app FROM ${role};
    GRANT SELECT,INSERT ON app.mutation_receipts TO ${role};
    GRANT SELECT,INSERT ON app.production_ideas TO ${role};
    GRANT UPDATE(title,pitch,client_account_id,status,version,updated_at) ON app.production_ideas TO ${role};
    GRANT SELECT,INSERT ON app.client_accounts,app.production_assignments TO ${role};
    GRANT UPDATE(name,deleted_at,deleted_by,version,logo_photo_id) ON app.client_accounts TO ${role};
    GRANT DELETE ON app.production_assignments TO ${role};
    GRANT SELECT,INSERT ON app.bug_reports TO ${role};
    GRANT UPDATE(email_status,attempts,next_attempt_at,lease_token,lease_until,sent_at,send_started_at,send_attempt_id) ON app.bug_reports TO ${role};
    GRANT USAGE ON SCHEMA app TO ${role};
    GRANT SELECT,INSERT ON app.email_feedback_events,app.email_suppressions TO ${role};
    GRANT SELECT, INSERT(singleton) ON app.alert_reconciliation_cursor TO ${role};
    GRANT UPDATE(organization_id,reservation_after,brief_after) ON app.alert_reconciliation_cursor TO ${role};
    GRANT SELECT,INSERT ON app.alert_preferences,app.user_alerts TO ${role};
    GRANT UPDATE(equipment_email,version) ON app.alert_preferences TO ${role};
    GRANT UPDATE(read_at,email_status,attempts,next_attempt_at,lease_token,lease_until,sent_at,send_started_at,send_attempt_id) ON app.user_alerts TO ${role};
    GRANT SELECT, INSERT ON app.users TO ${role};
    GRANT UPDATE (email, display_name, onboarded_at, deletion_requested_at, deletion_completed_at, deletion_username, deletion_retry_at) ON app.users TO ${role};
    GRANT SELECT ON app.organizations, app.organization_memberships, app.user_group_memberships TO ${role};
    GRANT UPDATE (name, reservation_days, version, logo_photo_id, logo_key, location, check_in_label, check_in_latitude, check_in_longitude, check_in_radius_meters) ON app.organizations TO ${role};
    GRANT UPDATE (role, status, version) ON app.organization_memberships TO ${role};
    GRANT UPDATE (name, archived_at, version) ON app.user_groups TO ${role};
    GRANT INSERT, DELETE ON app.user_group_memberships TO ${role};
    GRANT SELECT, INSERT ON app.organization_audit_events TO ${role};
    GRANT SELECT, INSERT ON app.organization_invitations TO ${role};
    GRANT UPDATE (status, accepted_by, accepted_at, version, delivery_status, attempts, next_attempt_at, lease_token, lease_until, delivered_at, send_started_at,send_attempt_id) ON app.organization_invitations TO ${role};
    GRANT INSERT ON app.organization_memberships TO ${role};
    GRANT SELECT, INSERT, DELETE ON app.organization_domains TO ${role};
    GRANT UPDATE (auto_join, version) ON app.organization_domains TO ${role};
    GRANT SELECT, INSERT ON app.organization_join_codes TO ${role};
    GRANT UPDATE (uses, revoked_at, version) ON app.organization_join_codes TO ${role};
    GRANT SELECT, INSERT ON app.join_code_attempts TO ${role};
    GRANT SELECT, INSERT ON app.organization_search_attempts TO ${role};
    GRANT SELECT, INSERT ON app.organization_access_requests TO ${role};
    GRANT UPDATE (status, decided_by, decided_at, version) ON app.organization_access_requests TO ${role};
    GRANT SELECT, INSERT ON app.user_groups, app.inventory, app.reservations, app.reservation_items TO ${role};
    GRANT UPDATE (name, category, status, photo_id,color_tag,kit_components,condition,version) ON app.inventory TO ${role};
    GRANT UPDATE (client_account_id,name,starts_at,ends_at,status,version,fulfillment_status,checked_out_at,returned_at) ON app.reservations TO ${role};
    GRANT DELETE ON app.reservation_items TO ${role};
    GRANT SELECT,INSERT ON app.equipment_checkouts,app.equipment_reports,app.equipment_events TO ${role};
    GRANT UPDATE(status,resolution,resolved_by,resolved_at,updated_at,version) ON app.equipment_reports TO ${role};
    GRANT UPDATE(returned_by,returned_at,return_condition,return_notes,missing_components,return_photo_id) ON app.equipment_checkouts TO ${role};
    GRANT SELECT, INSERT ON app.production_settings, app.production_briefs, app.production_brief_events, app.production_attachments, app.production_outbox TO ${role};
    GRANT UPDATE (version, reviewer_ids, executive_ids, approval_confirms_dates) ON app.production_settings TO ${role};
    GRANT UPDATE (client_account_id,data, status, version, submission, soft_holds, shoot_all_day, shoot_starts_at, shoot_ends_at, updated_at, deleted_at) ON app.production_briefs TO ${role};
    GRANT UPDATE (status) ON app.production_attachments TO ${role};
    GRANT UPDATE (status, attempts, next_attempt_at, lease_token, lease_until, sent_at, send_started_at,send_attempt_id) ON app.production_outbox TO ${role};
    GRANT SELECT, INSERT ON app.photo_uploads TO ${role};
    GRANT UPDATE (status, object_key, width, height, stored_size, sha256, finalization_started_at) ON app.photo_uploads TO ${role};
    GRANT EXECUTE ON FUNCTION app.delete_unused_equipment(uuid, integer) TO ${role};
    GRANT EXECUTE ON FUNCTION app.purge_expired_rows(), app.purge_expired_search_attempts(), app.purge_expired_receipts() TO ${role};
    GRANT EXECUTE ON FUNCTION app.claim_account_email(text, text, text, text, text) TO ${role};
  `
}
