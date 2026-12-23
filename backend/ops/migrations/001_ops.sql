-- Apply ONLY to the dedicated Ops database using DATABASE_URL_UNPOOLED.
-- An administrator sets the gysm_app login password separately; no password in SQL.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'gysm_app') THEN
    CREATE ROLE gysm_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='gysm_app' AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole))
     OR EXISTS (SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname='gysm_app') THEN
    RAISE EXCEPTION 'gysm_app must be restricted and have no role memberships';
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS public.tenants (
  id uuid PRIMARY KEY,
  auth_subject text UNIQUE NOT NULL,
  name text NOT NULL
);
CREATE TABLE IF NOT EXISTS public.ingestion_events (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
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
CREATE TABLE IF NOT EXISTS public.approval_requests (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  id uuid NOT NULL,
  ingestion_event_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reason text CHECK (length(reason) <= 500),
  decided_at timestamptz,
  decided_by text,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, ingestion_event_id),
  FOREIGN KEY (tenant_id, ingestion_event_id) REFERENCES public.ingestion_events (tenant_id, id),
  CHECK ((status = 'pending' AND decided_at IS NULL AND decided_by IS NULL) OR
         (status <> 'pending' AND decided_at IS NOT NULL AND decided_by IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS public.audit_logs (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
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
CREATE TABLE IF NOT EXISTS public.generated_apps (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  id uuid NOT NULL,
  ingestion_event_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind = 'supplier_verification'),
  status text NOT NULL DEFAULT 'preview' CHECK (status IN ('preview', 'published', 'revoked')),
  config jsonb NOT NULL,
  expires_at timestamptz,
  token_hash text,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, ingestion_event_id) REFERENCES public.ingestion_events (tenant_id, id)
);

ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS entry_hash text;
-- Fail rather than silently fabricate a chain for legacy records.
ALTER TABLE public.audit_logs ALTER COLUMN entry_hash SET NOT NULL;
DO $$ DECLARE tab text; BEGIN
  FOREACH tab IN ARRAY ARRAY['ingestion_events','approval_requests','audit_logs','generated_apps'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tab);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', tab);
    EXECUTE format('DROP POLICY IF EXISTS tenant_scope ON public.%I', tab);
    EXECUTE format($policy$CREATE POLICY tenant_scope ON public.%I TO gysm_app USING (tenant_id = nullif(current_setting('app.current_tenant',true),'')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.current_tenant',true),'')::uuid)$policy$, tab);
  END LOOP;
END $$;
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope ON public.tenants;
CREATE POLICY tenant_scope ON public.tenants TO gysm_app
 USING (auth_subject = nullif(current_setting('app.auth_subject',true),'') OR id = nullif(current_setting('app.current_tenant',true),'')::uuid)
 WITH CHECK (auth_subject = nullif(current_setting('app.auth_subject',true),''));
CREATE OR REPLACE FUNCTION public.reject_audit_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit_logs is append-only'; END $$;
DROP TRIGGER IF EXISTS audit_no_update_delete ON public.audit_logs;
CREATE TRIGGER audit_no_update_delete BEFORE UPDATE OR DELETE ON public.audit_logs
 FOR EACH ROW EXECUTE FUNCTION public.reject_audit_mutation();
DROP TRIGGER IF EXISTS audit_no_truncate ON public.audit_logs;
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON public.audit_logs
 FOR EACH STATEMENT EXECUTE FUNCTION public.reject_audit_mutation();
REVOKE ALL ON public.tenants, public.ingestion_events, public.approval_requests, public.audit_logs, public.generated_apps FROM PUBLIC, gysm_app;
GRANT USAGE ON SCHEMA public TO gysm_app;
GRANT SELECT, INSERT, UPDATE ON public.tenants, public.ingestion_events, public.approval_requests TO gysm_app;
GRANT SELECT, INSERT ON public.audit_logs TO gysm_app;
REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM gysm_app;
GRANT SELECT, INSERT, UPDATE ON public.generated_apps TO gysm_app;
GRANT USAGE, SELECT ON SEQUENCE public.audit_logs_seq_seq TO gysm_app;
