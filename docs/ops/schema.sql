-- DESIGN REFERENCE ONLY: not an automatic migration. Review before applying.
-- Separate namespace avoids collisions with the existing GYSM database.
CREATE SCHEMA IF NOT EXISTS ops;
CREATE TABLE ops.ingestion_events (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL CHECK (source IN ('whatsapp', 'voice', 'pdf')),
  invoice jsonb NOT NULL,
  tax jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'verified', 'approved', 'rejected')),
  idempotency_key text NOT NULL,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key)
);
CREATE TABLE ops.approval_requests (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  ingestion_event_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reason text CHECK (length(reason) <= 500),
  decided_at timestamptz,
  decided_by text,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, ingestion_event_id),
  FOREIGN KEY (tenant_id, ingestion_event_id) REFERENCES ops.ingestion_events (tenant_id, id),
  CHECK ((status = 'pending' AND decided_at IS NULL AND decided_by IS NULL) OR
         (status <> 'pending' AND decided_at IS NOT NULL AND decided_by IS NOT NULL))
);
CREATE TABLE ops.audit_logs (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY,
  created_at timestamptz NOT NULL,
  action text NOT NULL,
  actor text NOT NULL,
  target_ref uuid NOT NULL,
  payload jsonb NOT NULL,
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  prev_hash text NOT NULL CHECK (prev_hash ~ '^[0-9a-f]{64}$'),
  entry_hash text NOT NULL CHECK (entry_hash ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, seq),
  UNIQUE (tenant_id, entry_hash)
);
CREATE TABLE ops.generated_apps (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL,
  ingestion_event_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind = 'supplier_verification'),
  status text NOT NULL DEFAULT 'preview' CHECK (status IN ('preview', 'published', 'revoked')),
  config jsonb NOT NULL,
  expires_at timestamptz,
  token_hash text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, ingestion_event_id) REFERENCES ops.ingestion_events (tenant_id, id)
);
DO $$ DECLARE tab text; BEGIN
  FOREACH tab IN ARRAY ARRAY['ingestion_events', 'approval_requests', 'audit_logs', 'generated_apps'] LOOP
    EXECUTE format('ALTER TABLE ops.%I ENABLE ROW LEVEL SECURITY', tab);
    EXECUTE format('ALTER TABLE ops.%I FORCE ROW LEVEL SECURITY', tab);
    EXECUTE format('CREATE POLICY tenant_scope ON ops.%I USING (tenant_id = nullif(current_setting(''app.current_tenant'', true), '''')::uuid) WITH CHECK (tenant_id = nullif(current_setting(''app.current_tenant'', true), '''')::uuid)', tab);
  END LOOP;
END $$;
CREATE FUNCTION ops.reject_audit_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit_logs is append-only'; END $$;
CREATE TRIGGER audit_no_update_delete BEFORE UPDATE OR DELETE ON ops.audit_logs
  FOR EACH ROW EXECUTE FUNCTION ops.reject_audit_mutation();
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON ops.audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION ops.reject_audit_mutation();
-- Grant the runtime role only SELECT/INSERT on audit_logs. Never use a superuser,
-- BYPASSRLS role, schema owner or migration credentials for API requests.
