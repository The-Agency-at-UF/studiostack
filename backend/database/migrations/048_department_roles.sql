ALTER TABLE app.organization_memberships DROP CONSTRAINT organization_memberships_role_check;
ALTER TABLE app.organization_invitations DROP CONSTRAINT organization_invitations_role_check;

UPDATE app.organization_memberships SET role = 'production', version = version + 1 WHERE role = 'member';
UPDATE app.organization_invitations SET role = 'production', version = version + 1 WHERE role = 'member';

ALTER TABLE app.organization_memberships ADD CHECK (role IN ('owner', 'admin', 'production', 'client_services'));
ALTER TABLE app.organization_invitations ADD CHECK (role IN ('admin', 'production', 'client_services'));

ALTER TABLE app.organization_access_requests
  ADD COLUMN role text NOT NULL DEFAULT 'production' CHECK (role IN ('production', 'client_services'));
