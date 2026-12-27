-- Supplier verification records are keyed by the supplier's user id (users.id), which is app.user_id
-- for the supplier session. app_supplier() resolves to supplier_profiles.id, used by catalogue and
-- order tables, so supplier self-service policies on verification tables must compare to app_user().

DROP POLICY IF EXISTS supplier_all ON supplier_verifications;
CREATE POLICY supplier_all ON supplier_verifications FOR ALL
  USING (app_role() = 'supplier' AND supplier_id = app_user())
  WITH CHECK (app_role() = 'supplier' AND supplier_id = app_user());

DROP POLICY IF EXISTS supplier_all ON supplier_verification_documents;
CREATE POLICY supplier_all ON supplier_verification_documents FOR ALL
  USING (app_role() = 'supplier' AND supplier_id = app_user())
  WITH CHECK (app_role() = 'supplier' AND supplier_id = app_user());

DROP POLICY IF EXISTS supplier_all ON supplier_verification_status_history;
CREATE POLICY supplier_all ON supplier_verification_status_history FOR ALL
  USING (app_role() = 'supplier' AND supplier_id = app_user())
  WITH CHECK (app_role() = 'supplier' AND supplier_id = app_user());
