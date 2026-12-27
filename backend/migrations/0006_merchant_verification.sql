-- Merchant identity verification: applications, private documents, status history, admin review records.

CREATE TABLE merchant_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL UNIQUE DEFAULT app_tenant() REFERENCES tenants(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'incomplete' CHECK (status IN ('incomplete','pending_review','under_review','approved','rejected','requires_resubmission')),
  business_name text,
  business_address text,
  contact_number text,
  business_type text,
  privacy_ack_at timestamptz,
  submitted_at timestamptz,
  resubmitted_at timestamptz,
  review_started_at timestamptz,
  reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  decision_reason text,
  flagged_docs text[] NOT NULL DEFAULT '{}',
  checklist jsonb NOT NULL DEFAULT '{}',
  deletion_requested_at timestamptz,
  deletion_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX merchant_verifications_status_idx ON merchant_verifications (status, submitted_at);
CREATE TRIGGER merchant_verifications_upd BEFORE UPDATE ON merchant_verifications FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE verification_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL DEFAULT app_tenant() REFERENCES tenants(id) ON DELETE RESTRICT,
  verification_id uuid NOT NULL,
  doc_type text NOT NULL CHECK (doc_type IN ('id_front','id_back','selfie_with_id','dti_sec','bir','business_permit')),
  storage_key text,
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','application/pdf')),
  size_bytes int NOT NULL CHECK (size_bytes > 0),
  sha256 text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','replaced','deleted')),
  uploaded_by uuid,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  replaced_at timestamptz,
  deleted_at timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, verification_id) REFERENCES merchant_verifications (tenant_id, id),
  CHECK (status <> 'active' OR storage_key IS NOT NULL)
);
CREATE UNIQUE INDEX verification_one_active_doc ON verification_documents (verification_id, doc_type) WHERE status = 'active';

CREATE TABLE verification_status_history (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL DEFAULT app_tenant() REFERENCES tenants(id) ON DELETE RESTRICT,
  verification_id uuid NOT NULL,
  from_status text,
  to_status text NOT NULL,
  actor_user_id uuid,
  reason text,
  at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, verification_id) REFERENCES merchant_verifications (tenant_id, id)
);

CREATE TABLE verification_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL DEFAULT app_tenant() REFERENCES tenants(id) ON DELETE RESTRICT,
  verification_id uuid NOT NULL,
  admin_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  decision text NOT NULL CHECK (decision IN ('start_review','approve','reject','request_resubmission')),
  reason text,
  checklist jsonb NOT NULL DEFAULT '{}',
  flagged_docs text[] NOT NULL DEFAULT '{}',
  at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, verification_id) REFERENCES merchant_verifications (tenant_id, id)
);

-- Row-level security: a merchant sees only its own application; the platform administrator reviews all.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['merchant_verifications','verification_documents','verification_status_history','verification_reviews'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY admin_read ON %I FOR SELECT USING (app_is_admin())', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['merchant_verifications','verification_documents','verification_status_history'] LOOP
    EXECUTE format('CREATE POLICY merchant_all ON %I FOR ALL USING (tenant_id = app_tenant() AND app_is_merchant()) WITH CHECK (tenant_id = app_tenant() AND app_is_merchant())', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['merchant_verifications','verification_documents'] LOOP
    EXECUTE format('CREATE POLICY admin_update ON %I FOR UPDATE USING (app_is_admin()) WITH CHECK (app_is_admin())', t);
  END LOOP;
END $$;
CREATE POLICY admin_insert ON verification_status_history FOR INSERT WITH CHECK (app_is_admin());
CREATE POLICY admin_insert ON verification_reviews FOR INSERT WITH CHECK (app_is_admin());

-- Defence in depth: a merchant can only move its own application towards review; decisions belong to the administrator.
CREATE FUNCTION guard_verification_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF app_role() IN ('platform_admin', 'service') THEN RETURN NEW; END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status IN ('incomplete','rejected','requires_resubmission') AND NEW.status = 'pending_review') THEN
    RAISE EXCEPTION 'Only the platform administrator can change the verification decision';
  END IF;
  IF NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at OR NEW.decision_reason IS DISTINCT FROM OLD.decision_reason
     OR NEW.checklist IS DISTINCT FROM OLD.checklist OR NEW.review_started_at IS DISTINCT FROM OLD.review_started_at THEN
    RAISE EXCEPTION 'Review fields can only be changed by the platform administrator';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER merchant_verifications_guard BEFORE UPDATE ON merchant_verifications FOR EACH ROW EXECUTE FUNCTION guard_verification_update();

CREATE FUNCTION guard_verification_documents() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent text;
BEGIN
  IF app_role() IN ('platform_admin', 'service') THEN RETURN NEW; END IF;
  SELECT status INTO parent FROM merchant_verifications WHERE id = NEW.verification_id;
  IF parent IS NULL OR parent NOT IN ('incomplete','rejected','requires_resubmission') THEN
    RAISE EXCEPTION 'Documents cannot be changed while the application is in review or approved';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER verification_documents_guard BEFORE INSERT OR UPDATE ON verification_documents FOR EACH ROW EXECUTE FUNCTION guard_verification_documents();

-- Merchants that were approved before verification existed keep working.
INSERT INTO merchant_verifications (tenant_id, status, business_name, contact_number, business_type, reviewed_at, decision_reason, submitted_at)
SELECT id, 'approved', name, phone, business_type, coalesce(approved_at, now()), 'Approved before identity verification was introduced', created_at
FROM tenants WHERE status IN ('active','suspended','deactivated');

INSERT INTO platform_settings (key, value) VALUES
  ('require_merchant_verification', 'true'),
  ('verification_retention_rejected_days', '90'),
  ('verification_retention_abandoned_days', '60')
ON CONFLICT (key) DO NOTHING;

DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'tindahub_app') THEN
    GRANT SELECT, INSERT, UPDATE ON merchant_verifications, verification_documents, verification_status_history, verification_reviews TO tindahub_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO tindahub_app;
    REVOKE UPDATE ON verification_status_history, verification_reviews FROM tindahub_app;
  END IF;
END $$;
