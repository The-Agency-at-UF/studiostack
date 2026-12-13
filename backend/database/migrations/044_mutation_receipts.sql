-- Request hashes and deduplication remain on the permanent business records.
CREATE TABLE app.mutation_receipts (
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  scope text NOT NULL,
  request_id uuid NOT NULL,
  response jsonb NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (now()+interval '24 hours'),
  PRIMARY KEY (organization_id,actor_id,scope,request_id),
  FOREIGN KEY (organization_id,actor_id) REFERENCES app.organization_memberships(organization_id,user_id)
);
CREATE INDEX mutation_receipt_expiry ON app.mutation_receipts(expires_at);
ALTER TABLE app.mutation_receipts ENABLE ROW LEVEL SECURITY;
CREATE POLICY receipt_org ON app.mutation_receipts
USING (organization_id::text=current_setting('app.organization_id',true));
REVOKE ALL ON app.mutation_receipts FROM PUBLIC;

CREATE FUNCTION app.purge_expired_receipts() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  DELETE FROM app.mutation_receipts WHERE expires_at<=now();
$$;
REVOKE ALL ON FUNCTION app.purge_expired_receipts() FROM PUBLIC;
