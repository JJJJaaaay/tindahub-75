-- KYC expansion (merchant + supplier), server-verified subscriptions, and public cross-store discovery.
-- Non-destructive: existing rows/tables are preserved.

-- 1. Merchant verification: configurable requirements and more-info deadline.
ALTER TABLE merchant_verifications
  ADD COLUMN IF NOT EXISTS business_setup text NOT NULL DEFAULT 'home_based'
    CHECK (business_setup IN ('online_only','home_based','physical_store','hybrid')),
  ADD COLUMN IF NOT EXISTS more_info_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS more_info_deadline_at timestamptz,
  ADD COLUMN IF NOT EXISTS closed_reason text;

ALTER TABLE verification_documents DROP CONSTRAINT IF EXISTS verification_documents_doc_type_check;
ALTER TABLE verification_documents ADD CONSTRAINT verification_documents_doc_type_check
  CHECK (doc_type IN ('id_front','id_back','selfie_with_id','dti_sec','bir','business_permit','barangay_business_clearance','mayors_permit'));

-- 2. Supplier KYC tables (separate from merchant tenant-scoped records).
CREATE TABLE IF NOT EXISTS supplier_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'incomplete' CHECK (status IN ('incomplete','pending_review','under_review','approved','rejected','requires_resubmission')),
  business_name text,
  business_address text,
  contact_number text,
  business_type text,
  business_setup text NOT NULL DEFAULT 'online_only' CHECK (business_setup IN ('online_only','home_based','physical_store','hybrid')),
  privacy_ack_at timestamptz,
  submitted_at timestamptz,
  resubmitted_at timestamptz,
  review_started_at timestamptz,
  reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  decision_reason text,
  flagged_docs text[] NOT NULL DEFAULT '{}',
  checklist jsonb NOT NULL DEFAULT '{}',
  more_info_requested_at timestamptz,
  more_info_deadline_at timestamptz,
  closed_reason text,
  deletion_requested_at timestamptz,
  deletion_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS supplier_verifications_status_idx ON supplier_verifications (status, submitted_at);
CREATE TRIGGER supplier_verifications_upd BEFORE UPDATE ON supplier_verifications FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS supplier_verification_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  verification_id uuid NOT NULL REFERENCES supplier_verifications(id) ON DELETE CASCADE,
  doc_type text NOT NULL CHECK (doc_type IN ('id_front','id_back','selfie_with_id','dti_sec','bir','business_permit','barangay_business_clearance','mayors_permit')),
  storage_key text,
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','application/pdf')),
  size_bytes int NOT NULL CHECK (size_bytes > 0),
  sha256 text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','replaced','deleted')),
  uploaded_by uuid,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  replaced_at timestamptz,
  deleted_at timestamptz,
  CHECK (status <> 'active' OR storage_key IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS supplier_verification_one_active_doc ON supplier_verification_documents (verification_id, doc_type) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS supplier_verification_status_history (
  id bigserial PRIMARY KEY,
  supplier_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  verification_id uuid NOT NULL REFERENCES supplier_verifications(id) ON DELETE CASCADE,
  from_status text,
  to_status text NOT NULL,
  actor_user_id uuid,
  reason text,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS supplier_verification_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  verification_id uuid NOT NULL REFERENCES supplier_verifications(id) ON DELETE CASCADE,
  admin_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  decision text NOT NULL CHECK (decision IN ('start_review','approve','reject','request_resubmission')),
  reason text,
  checklist jsonb NOT NULL DEFAULT '{}',
  flagged_docs text[] NOT NULL DEFAULT '{}',
  at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE supplier_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE supplier_verifications FORCE ROW LEVEL SECURITY;
ALTER TABLE supplier_verification_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE supplier_verification_documents FORCE ROW LEVEL SECURITY;
ALTER TABLE supplier_verification_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE supplier_verification_status_history FORCE ROW LEVEL SECURITY;
ALTER TABLE supplier_verification_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE supplier_verification_reviews FORCE ROW LEVEL SECURITY;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['supplier_verifications','supplier_verification_documents','supplier_verification_status_history','supplier_verification_reviews'] LOOP
    EXECUTE format('CREATE POLICY admin_read ON %I FOR SELECT USING (app_is_admin())', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['supplier_verifications','supplier_verification_documents','supplier_verification_status_history'] LOOP
    EXECUTE format('CREATE POLICY supplier_all ON %I FOR ALL USING (app_role() = ''supplier'' AND supplier_id = app_supplier()) WITH CHECK (app_role() = ''supplier'' AND supplier_id = app_supplier())', t);
  END LOOP;
  CREATE POLICY admin_update ON supplier_verifications FOR UPDATE USING (app_is_admin()) WITH CHECK (app_is_admin());
  CREATE POLICY admin_update ON supplier_verification_documents FOR UPDATE USING (app_is_admin()) WITH CHECK (app_is_admin());
  CREATE POLICY admin_insert_svh ON supplier_verification_status_history FOR INSERT WITH CHECK (app_is_admin());
  CREATE POLICY admin_insert_svr ON supplier_verification_reviews FOR INSERT WITH CHECK (app_is_admin());
END $$;

CREATE FUNCTION guard_supplier_verification_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF app_role() IN ('platform_admin','service') THEN RETURN NEW; END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status IN ('incomplete','rejected','requires_resubmission') AND NEW.status = 'pending_review') THEN
    RAISE EXCEPTION 'Only the platform administrator can change the verification decision';
  END IF;
  IF NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at OR NEW.decision_reason IS DISTINCT FROM OLD.decision_reason
     OR NEW.checklist IS DISTINCT FROM OLD.checklist OR NEW.review_started_at IS DISTINCT FROM OLD.review_started_at THEN
    RAISE EXCEPTION 'Review fields can only be changed by the platform administrator';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER supplier_verifications_guard BEFORE UPDATE ON supplier_verifications FOR EACH ROW EXECUTE FUNCTION guard_supplier_verification_update();

CREATE FUNCTION guard_supplier_verification_documents() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent text;
BEGIN
  IF app_role() IN ('platform_admin','service') THEN RETURN NEW; END IF;
  SELECT status INTO parent FROM supplier_verifications WHERE id = NEW.verification_id;
  IF parent IS NULL OR parent NOT IN ('incomplete','rejected','requires_resubmission') THEN
    RAISE EXCEPTION 'Documents cannot be changed while the application is in review or approved';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER supplier_verification_documents_guard BEFORE INSERT OR UPDATE ON supplier_verification_documents FOR EACH ROW EXECUTE FUNCTION guard_supplier_verification_documents();

-- 3. Server-verified subscription workflow.
ALTER TABLE subscriptions
  ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS provider_ref text,
  ADD COLUMN IF NOT EXISTS provider_payment_id text,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS activated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;
CREATE INDEX IF NOT EXISTS subscriptions_provider_ref_idx ON subscriptions (provider, provider_ref);

CREATE TABLE IF NOT EXISTS subscription_checkouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  plan_id uuid NOT NULL REFERENCES subscription_plans(id) ON DELETE RESTRICT,
  periods int NOT NULL CHECK (periods BETWEEN 1 AND 36),
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  provider text NOT NULL DEFAULT 'paymongo',
  provider_ref text UNIQUE,
  checkout_url text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','cancelled','expired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 minutes'),
  paid_at timestamptz,
  verified_at timestamptz,
  subscription_id uuid REFERENCES subscriptions(id) ON DELETE SET NULL
);
ALTER TABLE subscription_checkouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_checkouts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_read ON subscription_checkouts FOR SELECT USING (tenant_id = app_tenant() AND app_is_merchant());
CREATE POLICY admin_read ON subscription_checkouts FOR SELECT USING (app_is_admin());
CREATE POLICY merchant_insert ON subscription_checkouts FOR INSERT WITH CHECK (tenant_id = app_tenant() AND app_role() = 'merchant_owner');
-- Verification happens in a service/admin context; those contexts must be able to lock and settle the row.
CREATE POLICY service_update ON subscription_checkouts FOR UPDATE USING (app_role() = 'service') WITH CHECK (app_role() = 'service');
CREATE POLICY admin_update ON subscription_checkouts FOR UPDATE USING (app_is_admin()) WITH CHECK (app_is_admin());

CREATE TABLE IF NOT EXISTS subscription_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id uuid NOT NULL REFERENCES subscription_checkouts(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  provider text NOT NULL,
  event_id text,
  provider_payment_id text,
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  status text NOT NULL CHECK (status IN ('paid','failed','refunded')),
  detail jsonb NOT NULL DEFAULT '{}',
  at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, event_id)
);
ALTER TABLE subscription_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_payments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_read ON subscription_payments FOR SELECT USING (tenant_id = app_tenant() AND app_is_merchant());
CREATE POLICY admin_read ON subscription_payments FOR SELECT USING (app_is_admin());
CREATE POLICY admin_insert ON subscription_payments FOR INSERT WITH CHECK (app_is_admin());

CREATE TABLE IF NOT EXISTS subscription_status_history (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  subscription_id uuid REFERENCES subscriptions(id) ON DELETE CASCADE,
  from_status text,
  to_status text NOT NULL,
  actor_user_id uuid,
  reason text,
  at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE subscription_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_status_history FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_read ON subscription_status_history FOR SELECT USING (tenant_id = app_tenant() AND app_is_merchant());
CREATE POLICY admin_read ON subscription_status_history FOR SELECT USING (app_is_admin());
CREATE POLICY admin_insert ON subscription_status_history FOR INSERT WITH CHECK (app_is_admin());

-- Platform-wide PayMongo credentials for subscription payments (admin only, encrypted at rest).
CREATE TABLE IF NOT EXISTS platform_payment_credentials (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  provider text NOT NULL DEFAULT 'paymongo' CHECK (provider = 'paymongo'),
  secret_key_enc text NOT NULL,
  webhook_secret_enc text,
  live_mode boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE platform_payment_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_payment_credentials FORCE ROW LEVEL SECURITY;
CREATE POLICY admin_all ON platform_payment_credentials FOR ALL USING (app_is_admin()) WITH CHECK (app_is_admin());

-- 4. Public discovery: curated, cross-store read functions. No private merchant fields are returned.
CREATE OR REPLACE FUNCTION public_store_product_count(
  p_q text DEFAULT NULL, p_category text DEFAULT NULL, p_min numeric DEFAULT NULL,
  p_max numeric DEFAULT NULL, p_store text DEFAULT NULL
) RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH base AS (
    SELECT p.id, min(v.selling_price) AS min_price, max(v.selling_price) AS max_price
    FROM products p
    JOIN product_variants v ON v.product_id = p.id AND v.tenant_id = p.tenant_id AND v.active
    JOIN stores s ON s.tenant_id = p.tenant_id AND s.is_published
    JOIN tenants t ON t.id = p.tenant_id AND t.status = 'active'
    JOIN merchant_verifications mv ON mv.tenant_id = t.id AND mv.status = 'approved'
    JOIN subscriptions sub ON sub.tenant_id = t.id AND sub.status = 'active' AND sub.period_end >= current_date
    LEFT JOIN categories c ON c.tenant_id = p.tenant_id AND c.id = p.category_id
    WHERE p.status = 'active'
      AND (p_q IS NULL OR p.name ILIKE '%' || p_q || '%' OR p.description ILIKE '%' || p_q || '%')
      AND (p_category IS NULL OR c.slug = p_category)
      AND (p_store IS NULL OR t.slug = lower(p_store))
    GROUP BY p.id
    HAVING (p_min IS NULL OR max(v.selling_price) >= p_min)
       AND (p_max IS NULL OR min(v.selling_price) <= p_max)
  )
  SELECT count(*) FROM base
$$;

CREATE OR REPLACE FUNCTION public_store_products(
  p_q text DEFAULT NULL, p_category text DEFAULT NULL, p_min numeric DEFAULT NULL,
  p_max numeric DEFAULT NULL, p_store text DEFAULT NULL, p_sort text DEFAULT 'newest',
  p_limit int DEFAULT 12, p_offset int DEFAULT 0
) RETURNS TABLE (
  id uuid, name text, slug text, image text, min_price numeric, max_price numeric,
  in_stock boolean, is_featured boolean, created_at timestamptz,
  store_name text, store_slug text, store_logo text, category_name text, category_slug text
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH base AS (
    SELECT p.id, p.name, p.slug, p.image_urls[1] AS image, p.is_featured, p.created_at,
           min(v.selling_price) AS min_price, max(v.selling_price) AS max_price,
           bool_or(coalesce(variant_available(v.id) > 0, true)) AS in_stock,
           s.name AS store_name, t.slug AS store_slug, s.logo_url AS store_logo,
           c.name AS category_name, c.slug AS category_slug
    FROM products p
    JOIN product_variants v ON v.product_id = p.id AND v.tenant_id = p.tenant_id AND v.active
    JOIN stores s ON s.tenant_id = p.tenant_id AND s.is_published
    JOIN tenants t ON t.id = p.tenant_id AND t.status = 'active'
    JOIN merchant_verifications mv ON mv.tenant_id = t.id AND mv.status = 'approved'
    JOIN subscriptions sub ON sub.tenant_id = t.id AND sub.status = 'active' AND sub.period_end >= current_date
    LEFT JOIN categories c ON c.tenant_id = p.tenant_id AND c.id = p.category_id AND c.active
    WHERE p.status = 'active'
      AND (p_q IS NULL OR p.name ILIKE '%' || p_q || '%' OR p.description ILIKE '%' || p_q || '%')
      AND (p_category IS NULL OR c.slug = p_category)
      AND (p_store IS NULL OR t.slug = lower(p_store))
    GROUP BY p.id, s.name, t.slug, s.logo_url, c.name, c.slug
    HAVING (p_min IS NULL OR max(v.selling_price) >= p_min)
       AND (p_max IS NULL OR min(v.selling_price) <= p_max)
  )
  SELECT b.id, b.name, b.slug, b.image, b.min_price, b.max_price, b.in_stock, b.is_featured, b.created_at,
         b.store_name, b.store_slug, b.store_logo, b.category_name, b.category_slug
  FROM base b
  ORDER BY CASE p_sort WHEN 'price_asc' THEN b.min_price END ASC NULLS LAST,
           CASE p_sort WHEN 'price_desc' THEN b.min_price END DESC NULLS LAST,
           CASE p_sort WHEN 'name' THEN b.name END ASC NULLS LAST,
           b.created_at DESC, b.id
  LIMIT least(greatest(p_limit, 1), 48) OFFSET greatest(p_offset, 0)
$$;

CREATE OR REPLACE FUNCTION public_store_categories(p_store text DEFAULT NULL)
RETURNS TABLE (name text, slug text, store_count bigint) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.name, c.slug, count(DISTINCT p.tenant_id)::bigint
  FROM categories c
  JOIN products p ON p.tenant_id = c.tenant_id AND p.category_id = c.id AND p.status = 'active'
  JOIN stores s ON s.tenant_id = p.tenant_id AND s.is_published
  JOIN tenants t ON t.id = p.tenant_id AND t.status = 'active'
  JOIN merchant_verifications mv ON mv.tenant_id = t.id AND mv.status = 'approved'
  JOIN subscriptions sub ON sub.tenant_id = t.id AND sub.status = 'active' AND sub.period_end >= current_date
  WHERE c.active AND (p_store IS NULL OR t.slug = lower(p_store))
  GROUP BY c.name, c.slug
  ORDER BY c.name
$$;

CREATE OR REPLACE FUNCTION public_store_product_detail(p_store_slug text, p_product_slug text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'id', p.id, 'name', p.name, 'slug', p.slug, 'description', p.description,
    'images', p.image_urls, 'attributes', p.attributes,
    'category', CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object('name', c.name, 'slug', c.slug) END,
    'store', jsonb_build_object('name', s.name, 'slug', t.slug, 'logo_url', s.logo_url, 'tagline', s.tagline, 'description', s.description),
    'variants', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', v.id, 'sku', v.sku, 'name', v.name, 'options', v.options,
        'price', v.selling_price, 'image_url', v.image_url,
        'in_stock', coalesce(variant_available(v.id) > 0, true)
      ) ORDER BY v.selling_price, v.name), '[]')
      FROM product_variants v WHERE v.product_id = p.id AND v.tenant_id = p.tenant_id AND v.active
    )
  )
  FROM products p
  JOIN stores s ON s.tenant_id = p.tenant_id AND s.is_published
  JOIN tenants t ON t.id = p.tenant_id AND t.slug = lower(p_store_slug) AND t.status = 'active'
  JOIN merchant_verifications mv ON mv.tenant_id = t.id AND mv.status = 'approved'
  JOIN subscriptions sub ON sub.tenant_id = t.id AND sub.status = 'active' AND sub.period_end >= current_date
  LEFT JOIN categories c ON c.tenant_id = p.tenant_id AND c.id = p.category_id AND c.active
  WHERE p.slug = p_product_slug AND p.status = 'active' AND p.tenant_id = t.id
$$;

REVOKE ALL ON FUNCTION public_store_product_count(text,text,numeric,numeric,text),
  public_store_products(text,text,numeric,numeric,text,text,int,int),
  public_store_categories(text),
  public_store_product_detail(text,text) FROM PUBLIC;

DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'tindahub_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON supplier_verifications, supplier_verification_documents,
      supplier_verification_status_history, supplier_verification_reviews, subscription_checkouts,
      subscription_status_history, platform_payment_credentials TO tindahub_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON subscription_payments TO tindahub_app;
    GRANT USAGE, SELECT ON SEQUENCE supplier_verification_status_history_id_seq,
      subscription_status_history_id_seq TO tindahub_app;
    GRANT EXECUTE ON FUNCTION public_store_product_count(text,text,numeric,numeric,text),
      public_store_products(text,text,numeric,numeric,text,text,int,int),
      public_store_categories(text),
      public_store_product_detail(text,text) TO tindahub_app;
  END IF;
END $$;
