-- PayMongo credentials per merchant, webhook idempotency, email outbox, password reset tokens.

ALTER TABLE payments DROP CONSTRAINT payments_provider_check;
ALTER TABLE payments ADD CONSTRAINT payments_provider_check CHECK (provider IN ('manual','sandbox','paymongo'));
ALTER TABLE payments ADD COLUMN provider_payment_id text, ADD COLUMN checkout_url text;
CREATE UNIQUE INDEX payments_provider_ref_uq ON payments (provider, provider_ref) WHERE provider = 'paymongo' AND provider_ref IS NOT NULL;

CREATE TABLE payment_credentials (
  tenant_id uuid PRIMARY KEY DEFAULT app_tenant() REFERENCES tenants(id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'paymongo' CHECK (provider = 'paymongo'),
  secret_key_enc text NOT NULL,
  webhook_secret_enc text,
  live_mode boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE payment_credentials ENABLE ROW LEVEL SECURITY; ALTER TABLE payment_credentials FORCE ROW LEVEL SECURITY;
CREATE POLICY merchant_all ON payment_credentials FOR ALL USING (tenant_id = app_tenant() AND app_is_merchant()) WITH CHECK (tenant_id = app_tenant() AND app_is_merchant());

CREATE TABLE webhook_events (
  provider text NOT NULL,
  event_id text NOT NULL,
  tenant_id uuid NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, event_id)
);

CREATE FUNCTION tenant_by_slug(p_slug text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM tenants WHERE slug = lower(p_slug)
$$;
REVOKE ALL ON FUNCTION tenant_by_slug(text) FROM PUBLIC;

CREATE TABLE email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid,
  to_email text NOT NULL,
  subject text NOT NULL,
  body_text text NOT NULL,
  reply_to text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed')),
  attempts int NOT NULL DEFAULT 0,
  last_error text,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX email_outbox_queue_idx ON email_outbox (next_attempt_at) WHERE status = 'queued';

CREATE TABLE password_resets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX password_resets_user_idx ON password_resets (user_id, created_at DESC);

ALTER TABLE users ADD COLUMN marketing_opt_out boolean NOT NULL DEFAULT false;
ALTER TABLE tenant_settings ADD COLUMN email_notifications boolean NOT NULL DEFAULT false;

DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'tindahub_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON payment_credentials, webhook_events, email_outbox, password_resets TO tindahub_app;
    GRANT EXECUTE ON FUNCTION tenant_by_slug(text) TO tindahub_app;
    REVOKE DELETE ON webhook_events FROM tindahub_app;
  END IF;
END $$;
