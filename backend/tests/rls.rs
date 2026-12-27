//! Database-level tests: RLS isolation, context leakage across pooled connections, composite foreign keys, append-only tables.
//! Needs TEST_OWNER_URL (the owner role, which has BYPASSRLS) and TEST_APP_URL (the restricted application role).
use serde_json::Value;
use sqlx::{postgres::PgPoolOptions, PgPool};
use uuid::Uuid;

fn owner_url() -> String { std::env::var("TEST_OWNER_URL").unwrap_or_else(|_| "postgres://tindahub_owner:owner_dev_pw@localhost:5432/tindahub_test".into()) }
fn app_url() -> String { std::env::var("TEST_APP_URL").unwrap_or_else(|_| "postgres://tindahub_app:app_dev_pw@localhost:5432/tindahub_test".into()) }

struct Fixture { owner: PgPool, app: PgPool, a: Uuid, b: Uuid, product_a: Uuid, user_a: Uuid }

async fn setup() -> Fixture {
    let owner = PgPoolOptions::new().max_connections(2).connect(&owner_url()).await.unwrap();
    sqlx::migrate!("./migrations").run(&owner).await.unwrap();
    let app = PgPoolOptions::new().max_connections(1).connect(&app_url()).await.unwrap();
    let tag = Uuid::new_v4().simple().to_string();
    let mut ids = vec![];
    for n in ["a", "b"] {
        let u: Uuid = sqlx::query_scalar("INSERT INTO users (email, password_hash, full_name, role) VALUES ($1,'x','Owner','merchant_owner') RETURNING id").bind(format!("{n}{tag}@t.test")).fetch_one(&owner).await.unwrap();
        let t: Uuid = sqlx::query_scalar("INSERT INTO tenants (name, slug, owner_user_id, status) VALUES ($1,$2,$3,'active') RETURNING id").bind(format!("Tenant {n}")).bind(format!("t-{n}-{}", &tag[..8])).bind(u).fetch_one(&owner).await.unwrap();
        ids.push((u, t));
    }
    let product_a: Uuid = sqlx::query_scalar("INSERT INTO products (tenant_id, name, slug) VALUES ($1,'A product',$2) RETURNING id").bind(ids[0].1).bind(format!("pa-{tag}")).fetch_one(&owner).await.unwrap();
    sqlx::query("INSERT INTO products (tenant_id, name, slug) VALUES ($1,'B product',$2)").bind(ids[1].1).bind(format!("pb-{tag}")).execute(&owner).await.unwrap();
    Fixture { owner, app, a: ids[0].1, b: ids[1].1, product_a, user_a: ids[0].0 }
}

async fn ctx(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, tenant: Option<Uuid>, user: Option<Uuid>, role: &str) {
    sqlx::query("SELECT set_config('app.tenant_id',$1,true), set_config('app.user_id',$2,true), set_config('app.role',$3,true), set_config('app.supplier_id','',true)")
        .bind(tenant.map(|t| t.to_string()).unwrap_or_default()).bind(user.map(|t| t.to_string()).unwrap_or_default()).bind(role).execute(&mut **tx).await.unwrap();
}

#[tokio::test]
async fn app_role_cannot_bypass_rls() {
    let f = setup().await;
    let (sup, bypass): (bool, bool) = sqlx::query_as("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user").fetch_one(&f.app).await.unwrap();
    assert!(!sup && !bypass);
}

#[tokio::test]
async fn no_context_means_no_rows() {
    let f = setup().await;
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM products").fetch_one(&f.app).await.unwrap();
    assert_eq!(n, 0, "tenant tables must be empty when no tenant context is set");
}

#[tokio::test]
async fn tenant_sees_only_its_own_rows() {
    let f = setup().await;
    let mut tx = f.app.begin().await.unwrap();
    ctx(&mut tx, Some(f.a), Some(f.user_a), "merchant_owner").await;
    let names: Vec<String> = sqlx::query_scalar("SELECT name FROM products").fetch_all(&mut *tx).await.unwrap();
    assert_eq!(names, vec!["A product".to_string()]);
    let other: i64 = sqlx::query_scalar("SELECT count(*) FROM products WHERE tenant_id = $1").bind(f.b).fetch_one(&mut *tx).await.unwrap();
    assert_eq!(other, 0);
}

#[tokio::test]
async fn cannot_write_into_another_tenant() {
    let f = setup().await;
    let mut tx = f.app.begin().await.unwrap();
    ctx(&mut tx, Some(f.a), Some(f.user_a), "merchant_owner").await;
    let r = sqlx::query("INSERT INTO products (tenant_id, name, slug) VALUES ($1,'sneaky','sneaky')").bind(f.b).execute(&mut *tx).await;
    assert!(r.is_err(), "inserting a row for another tenant must be rejected by the RLS WITH CHECK");
    drop(tx);
    let mut tx = f.app.begin().await.unwrap();
    ctx(&mut tx, Some(f.a), Some(f.user_a), "merchant_owner").await;
    let updated = sqlx::query("UPDATE products SET name = 'hacked' WHERE tenant_id = $1").bind(f.b).execute(&mut *tx).await.unwrap().rows_affected();
    assert_eq!(updated, 0);
    let deleted = sqlx::query("DELETE FROM products WHERE tenant_id = $1").bind(f.b).execute(&mut *tx).await.unwrap().rows_affected();
    assert_eq!(deleted, 0);
}

#[tokio::test]
async fn context_does_not_leak_between_pooled_uses_of_one_connection() {
    let f = setup().await;
    {
        let mut tx = f.app.begin().await.unwrap();
        ctx(&mut tx, Some(f.a), Some(f.user_a), "merchant_owner").await;
        let n: i64 = sqlx::query_scalar("SELECT count(*) FROM products").fetch_one(&mut *tx).await.unwrap();
        assert_eq!(n, 1);
        tx.commit().await.unwrap();
    }
    // pool has a single connection, so this reuses the same one
    let tenant: Option<String> = sqlx::query_scalar("SELECT nullif(current_setting('app.tenant_id', true), '')").fetch_one(&f.app).await.unwrap();
    assert!(tenant.is_none(), "tenant setting must reset after the transaction ends");
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM products").fetch_one(&f.app).await.unwrap();
    assert_eq!(n, 0);
}

#[tokio::test]
async fn customer_role_cannot_read_merchant_only_tables() {
    let f = setup().await;
    let mut tx = f.app.begin().await.unwrap();
    ctx(&mut tx, Some(f.a), None, "customer").await;
    for table in ["customers", "expenses", "payables", "purchase_orders", "stock_movements", "income_entries"] {
        let n: i64 = sqlx::query_scalar(&format!("SELECT count(*) FROM {table}")).fetch_one(&mut *tx).await.unwrap();
        assert_eq!(n, 0, "{table} must be invisible to customers");
    }
}

#[tokio::test]
async fn composite_foreign_keys_block_cross_tenant_references() {
    let f = setup().await;
    // variant of tenant B pointing at tenant A's product
    let r = sqlx::query("INSERT INTO product_variants (tenant_id, product_id, sku, selling_price) VALUES ($1,$2,'X-CROSS',1)").bind(f.b).bind(f.product_a).execute(&f.owner).await;
    assert!(r.is_err(), "a row may not reference another tenant's parent row, even for the table owner");
}

#[tokio::test]
async fn audit_and_stock_tables_are_append_only_for_the_app_role() {
    let f = setup().await;
    let mut tx = f.app.begin().await.unwrap();
    ctx(&mut tx, Some(f.a), Some(f.user_a), "merchant_owner").await;
    sqlx::query("INSERT INTO audit_logs (action) VALUES ('test.event')").execute(&mut *tx).await.unwrap();
    let upd = sqlx::query("UPDATE audit_logs SET action = 'tampered'").execute(&mut *tx).await;
    assert!(upd.is_err(), "audit logs cannot be updated");
    drop(tx);
    let mut tx = f.app.begin().await.unwrap();
    ctx(&mut tx, Some(f.a), Some(f.user_a), "merchant_owner").await;
    let del = sqlx::query("DELETE FROM audit_logs").execute(&mut *tx).await;
    assert!(del.is_err(), "audit logs cannot be deleted");
}

#[tokio::test]
async fn money_columns_are_exact_decimals_and_checked() {
    let f = setup().await;
    let v: String = sqlx::query_scalar("SELECT (0.1::numeric + 0.2::numeric)::text").fetch_one(&f.owner).await.unwrap();
    assert_eq!(v, "0.3");
    let bad = sqlx::query("INSERT INTO products (tenant_id, name, slug, markup_value) VALUES ($1,'neg','neg-1',-5)").bind(f.a).execute(&f.owner).await;
    assert!(bad.is_err());
}

#[tokio::test]
async fn supplier_kyc_tables_enforce_owner_scope_and_review_triggers() {
    let f = setup().await;
    let tag = Uuid::new_v4().simple().to_string();
    let su_a: Uuid = sqlx::query_scalar("INSERT INTO users (email,password_hash,full_name,role) VALUES ($1,'x','Supplier A','supplier') RETURNING id")
        .bind(format!("sup-a-{tag}@t.test")).fetch_one(&f.owner).await.unwrap();
    let su_b: Uuid = sqlx::query_scalar("INSERT INTO users (email,password_hash,full_name,role) VALUES ($1,'x','Supplier B','supplier') RETURNING id")
        .bind(format!("sup-b-{tag}@t.test")).fetch_one(&f.owner).await.unwrap();
    let admin_id: Uuid = sqlx::query_scalar("INSERT INTO users (email,password_hash,full_name,role) VALUES ($1,'x','Admin','platform_admin') RETURNING id")
        .bind(format!("admin-{tag}@t.test")).fetch_one(&f.owner).await.unwrap();

    // A supplier can create and submit its own KYC row through the app role. The row is keyed by
    // users.id (app_user()); app_supplier() is the supplier_profiles id used by catalogue tables.
    let mut tx = f.app.begin().await.unwrap();
    ctx(&mut tx, None, Some(su_a), "supplier").await;
    let vid: Uuid = sqlx::query_scalar("INSERT INTO supplier_verifications (supplier_id, business_name, business_setup) VALUES ($1,'Supplier A','online_only') RETURNING id")
        .bind(su_a).fetch_one(&mut *tx).await.unwrap();
    sqlx::query("INSERT INTO supplier_verification_documents (supplier_id, verification_id, doc_type, storage_key, mime_type, size_bytes, sha256) VALUES ($1,$2,'id_front','doc-key-1','image/png',128,'deadbeef')")
        .bind(su_a).bind(vid).execute(&mut *tx).await.unwrap();
    sqlx::query("INSERT INTO supplier_verification_status_history (supplier_id, verification_id, from_status, to_status) VALUES ($1,$2,NULL,'incomplete')")
        .bind(su_a).bind(vid).execute(&mut *tx).await.unwrap();
    sqlx::query("UPDATE supplier_verifications SET status='pending_review' WHERE id=$1").bind(vid).execute(&mut *tx).await.unwrap();
    let status: String = sqlx::query_scalar("SELECT status FROM supplier_verifications WHERE id=$1").bind(vid).fetch_one(&mut *tx).await.unwrap();
    assert_eq!(status, "pending_review");
    tx.commit().await.unwrap();

    // Suppliers cannot self-approve, revert a submitted application, or keep editing documents in review.
    {
        let mut tx = f.app.begin().await.unwrap();
        ctx(&mut tx, None, Some(su_a), "supplier").await;
        let r = sqlx::query("UPDATE supplier_verifications SET status='approved' WHERE id=$1").bind(vid).execute(&mut *tx).await;
        assert!(r.is_err(), "supplier must not self-approve");
    }
    {
        let mut tx = f.app.begin().await.unwrap();
        ctx(&mut tx, None, Some(su_a), "supplier").await;
        let r = sqlx::query("UPDATE supplier_verifications SET status='incomplete' WHERE id=$1").bind(vid).execute(&mut *tx).await;
        assert!(r.is_err(), "supplier must not revert a submitted application");
    }
    {
        let mut tx = f.app.begin().await.unwrap();
        ctx(&mut tx, None, Some(su_a), "supplier").await;
        let r = sqlx::query("INSERT INTO supplier_verification_documents (supplier_id, verification_id, doc_type, storage_key, mime_type, size_bytes, sha256) VALUES ($1,$2,'id_back','doc-key-2','image/png',128,'cafebabe')")
            .bind(su_a).bind(vid).execute(&mut *tx).await;
        assert!(r.is_err(), "documents are locked while the application is pending review");
    }

    // Supplier B cannot see or modify supplier A's verification rows.
    {
        let mut tx = f.app.begin().await.unwrap();
        ctx(&mut tx, None, Some(su_b), "supplier").await;
        for table in ["supplier_verifications", "supplier_verification_documents", "supplier_verification_status_history", "supplier_verification_reviews"] {
            let n: i64 = sqlx::query_scalar(&format!("SELECT count(*) FROM {table}")).fetch_one(&mut *tx).await.unwrap();
            assert_eq!(n, 0, "supplier B must not see supplier A rows in {table}");
        }
        let upd = sqlx::query("UPDATE supplier_verifications SET business_name='Hacked' WHERE id=$1").bind(vid).execute(&mut *tx).await.unwrap().rows_affected();
        assert_eq!(upd, 0, "supplier B cannot update supplier A's verification");
        let del = sqlx::query("DELETE FROM supplier_verification_documents WHERE supplier_id=$1").bind(su_a).execute(&mut *tx).await.unwrap().rows_affected();
        assert_eq!(del, 0, "supplier B cannot delete supplier A's documents");
    }
    {
        let mut tx = f.app.begin().await.unwrap();
        ctx(&mut tx, None, Some(su_b), "supplier").await;
        let ins = sqlx::query("INSERT INTO supplier_verifications (supplier_id) VALUES ($1)").bind(su_a).execute(&mut *tx).await;
        assert!(ins.is_err(), "supplier B cannot insert a verification row for supplier A");
    }

    // Only the platform administrator can approve and write review records.
    {
        let mut tx = f.app.begin().await.unwrap();
        ctx(&mut tx, None, Some(admin_id), "platform_admin").await;
        let n: i64 = sqlx::query_scalar("SELECT count(*) FROM supplier_verifications WHERE id=$1").bind(vid).fetch_one(&mut *tx).await.unwrap();
        assert_eq!(n, 1);
        let upd = sqlx::query("UPDATE supplier_verifications SET status='approved' WHERE id=$1").bind(vid).execute(&mut *tx).await.unwrap().rows_affected();
        assert_eq!(upd, 1, "admin can approve");
        sqlx::query("INSERT INTO supplier_verification_reviews (supplier_id, verification_id, admin_user_id, decision) VALUES ($1,$2,$3,'approve')")
            .bind(su_a).bind(vid).bind(admin_id).execute(&mut *tx).await.unwrap();
        let rv: i64 = sqlx::query_scalar("SELECT count(*) FROM supplier_verification_reviews WHERE verification_id=$1").bind(vid).fetch_one(&mut *tx).await.unwrap();
        assert_eq!(rv, 1);
        tx.commit().await.unwrap();
    }
    {
        let mut tx = f.app.begin().await.unwrap();
        ctx(&mut tx, None, Some(su_b), "supplier").await;
        let rv: i64 = sqlx::query_scalar("SELECT count(*) FROM supplier_verification_reviews").fetch_one(&mut *tx).await.unwrap();
        assert_eq!(rv, 0, "suppliers cannot read review records");
    }
    {
        let mut tx = f.app.begin().await.unwrap();
        ctx(&mut tx, None, Some(su_b), "supplier").await;
        let ins = sqlx::query("INSERT INTO supplier_verification_reviews (supplier_id, verification_id, admin_user_id, decision) VALUES ($1,$2,$3,'approve')")
            .bind(su_b).bind(vid).bind(admin_id).execute(&mut *tx).await;
        assert!(ins.is_err(), "suppliers cannot write review records");
    }
}

#[tokio::test]
async fn subscription_tables_are_tenant_isolated_and_platform_credentials_admin_only() {
    let f = setup().await;
    let tag = Uuid::new_v4().simple().to_string();
    let plan_id: Uuid = sqlx::query_scalar("INSERT INTO subscription_plans (name, price) VALUES ($1, 299) RETURNING id")
        .bind(format!("RLS Plan {tag}")).fetch_one(&f.owner).await.unwrap();
    let ca: Uuid = sqlx::query_scalar("INSERT INTO subscription_checkouts (tenant_id, plan_id, periods, amount) VALUES ($1,$2,1,299) RETURNING id")
        .bind(f.a).bind(plan_id).fetch_one(&f.owner).await.unwrap();
    let cb: Uuid = sqlx::query_scalar("INSERT INTO subscription_checkouts (tenant_id, plan_id, periods, amount) VALUES ($1,$2,1,299) RETURNING id")
        .bind(f.b).bind(plan_id).fetch_one(&f.owner).await.unwrap();
    for (tenant, checkout, suffix) in [(f.a, ca, "a"), (f.b, cb, "b")] {
        sqlx::query("INSERT INTO subscription_payments (checkout_id, tenant_id, provider, event_id, provider_payment_id, amount, status) VALUES ($1,$2,'paymongo',$3,'pay_1',299,'paid')")
            .bind(checkout).bind(tenant).bind(format!("evt-{tag}-{suffix}")).execute(&f.owner).await.unwrap();
        sqlx::query("INSERT INTO subscription_status_history (tenant_id, from_status, to_status, reason) VALUES ($1,NULL,'active','test')")
            .bind(tenant).execute(&f.owner).await.unwrap();
    }
    // Singleton platform credentials row; upsert keeps reruns on a persistent test database idempotent.
    sqlx::query("INSERT INTO platform_payment_credentials (secret_key_enc, live_mode) VALUES ('enc-test', false) ON CONFLICT (id) DO UPDATE SET secret_key_enc=EXCLUDED.secret_key_enc, live_mode=EXCLUDED.live_mode")
        .execute(&f.owner).await.unwrap();

    // Merchant A can read only tenant A rows and can insert a pending checkout for itself.
    let pending_a: Uuid;
    {
        let mut tx = f.app.begin().await.unwrap();
        ctx(&mut tx, Some(f.a), Some(f.user_a), "merchant_owner").await;
        let checkouts: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM subscription_checkouts").fetch_all(&mut *tx).await.unwrap();
        assert_eq!(checkouts, vec![ca], "merchant A sees only its own checkout");
        let payments: i64 = sqlx::query_scalar("SELECT count(*) FROM subscription_payments").fetch_one(&mut *tx).await.unwrap();
        assert_eq!(payments, 1);
        let wrong_payments: i64 = sqlx::query_scalar("SELECT count(*) FROM subscription_payments WHERE tenant_id=$1").bind(f.b).fetch_one(&mut *tx).await.unwrap();
        assert_eq!(wrong_payments, 0);
        let history: i64 = sqlx::query_scalar("SELECT count(*) FROM subscription_status_history").fetch_one(&mut *tx).await.unwrap();
        assert_eq!(history, 1);
        let creds: i64 = sqlx::query_scalar("SELECT count(*) FROM platform_payment_credentials").fetch_one(&mut *tx).await.unwrap();
        assert_eq!(creds, 0, "platform PayMongo credentials are not readable by merchants");

        pending_a = sqlx::query_scalar("INSERT INTO subscription_checkouts (tenant_id, plan_id, periods, amount) VALUES ($1,$2,1,299) RETURNING id")
            .bind(f.a).bind(plan_id).fetch_one(&mut *tx).await.unwrap();
        // No merchant UPDATE policy on checkouts: a merchant cannot mark its own checkout paid.
        let upd = sqlx::query("UPDATE subscription_checkouts SET status='paid' WHERE id=$1").bind(pending_a).execute(&mut *tx).await.unwrap().rows_affected();
        assert_eq!(upd, 0, "merchants cannot settle their own subscription checkout");
        tx.commit().await.unwrap();
    }
    let still_pending: String = sqlx::query_scalar("SELECT status FROM subscription_checkouts WHERE id=$1").bind(pending_a).fetch_one(&f.owner).await.unwrap();
    assert_eq!(still_pending, "pending");

    // Cross-tenant checkout insert, payment insert, subscription insert, and credential writes fail.
    {
        let mut tx = f.app.begin().await.unwrap();
        ctx(&mut tx, Some(f.a), Some(f.user_a), "merchant_owner").await;
        let r = sqlx::query("INSERT INTO subscription_checkouts (tenant_id, plan_id, periods, amount) VALUES ($1,$2,1,299)").bind(f.b).bind(plan_id).execute(&mut *tx).await;
        assert!(r.is_err(), "merchant A cannot create a checkout for tenant B");
    }
    {
        let mut tx = f.app.begin().await.unwrap();
        ctx(&mut tx, Some(f.a), Some(f.user_a), "merchant_owner").await;
        let r = sqlx::query("INSERT INTO subscription_payments (checkout_id, tenant_id, provider, amount, status) VALUES ($1,$2,'paymongo',299,'paid')").bind(ca).bind(f.a).execute(&mut *tx).await;
        assert!(r.is_err(), "merchants cannot insert payment records");
    }
    {
        let mut tx = f.app.begin().await.unwrap();
        ctx(&mut tx, Some(f.a), Some(f.user_a), "merchant_owner").await;
        let r = sqlx::query("INSERT INTO subscriptions (tenant_id, plan_id, status, period_start, period_end, amount) VALUES ($1,$2,'active',current_date,current_date + 30,299)").bind(f.a).bind(plan_id).execute(&mut *tx).await;
        assert!(r.is_err(), "merchants cannot activate their own subscription row");
    }
    {
        let mut tx = f.app.begin().await.unwrap();
        ctx(&mut tx, Some(f.a), Some(f.user_a), "merchant_owner").await;
        let r = sqlx::query("INSERT INTO platform_payment_credentials (secret_key_enc, live_mode) VALUES ('evil', false) ON CONFLICT (id) DO UPDATE SET secret_key_enc='evil'").execute(&mut *tx).await;
        assert!(r.is_err(), "merchants cannot write platform payment credentials");
    }

    // Customers cannot read subscription billing tables at all.
    {
        let mut tx = f.app.begin().await.unwrap();
        ctx(&mut tx, Some(f.a), None, "customer").await;
        let n: i64 = sqlx::query_scalar("SELECT count(*) FROM subscription_checkouts").fetch_one(&mut *tx).await.unwrap();
        assert_eq!(n, 0);
        let n2: i64 = sqlx::query_scalar("SELECT count(*) FROM subscription_status_history").fetch_one(&mut *tx).await.unwrap();
        assert_eq!(n2, 0);
        let creds: i64 = sqlx::query_scalar("SELECT count(*) FROM platform_payment_credentials").fetch_one(&mut *tx).await.unwrap();
        assert_eq!(creds, 0);
    }

    // Backend service context can settle a pending checkout for its tenant.
    {
        let mut tx = f.app.begin().await.unwrap();
        ctx(&mut tx, Some(f.a), None, "service").await;
        let upd = sqlx::query("UPDATE subscription_checkouts SET status='paid' WHERE id=$1").bind(pending_a).execute(&mut *tx).await.unwrap().rows_affected();
        assert_eq!(upd, 1, "service context verifies and settles a checkout");
        tx.commit().await.unwrap();
    }

    // Platform admin sees everything and manages credentials/payments.
    {
        let mut tx = f.app.begin().await.unwrap();
        ctx(&mut tx, None, None, "platform_admin").await;
        let visible: i64 = sqlx::query_scalar("SELECT count(*) FROM subscription_checkouts WHERE id IN ($1,$2,$3)").bind(ca).bind(cb).bind(pending_a).fetch_one(&mut *tx).await.unwrap();
        assert_eq!(visible, 3);
        let upd = sqlx::query("UPDATE subscription_checkouts SET status='paid' WHERE id=$1").bind(cb).execute(&mut *tx).await.unwrap().rows_affected();
        assert_eq!(upd, 1);
        sqlx::query("INSERT INTO subscription_payments (checkout_id, tenant_id, provider, event_id, provider_payment_id, amount, status) VALUES ($1,$2,'paymongo',$3,'pay_2',299,'paid')")
            .bind(cb).bind(f.b).bind(format!("evt-{tag}-admin")).execute(&mut *tx).await.unwrap();
        let creds: i64 = sqlx::query_scalar("SELECT count(*) FROM platform_payment_credentials").fetch_one(&mut *tx).await.unwrap();
        assert_eq!(creds, 1);
        tx.commit().await.unwrap();
    }
}

#[tokio::test]
async fn public_discovery_only_lists_eligible_stores_with_public_fields() {
    let f = setup().await;
    let tag = Uuid::new_v4().simple().to_string();
    let short = &tag[..10];
    let q = format!("Disc {tag}");
    let plan_id: Uuid = sqlx::query_scalar("INSERT INTO subscription_plans (name, price) VALUES ($1, 299) RETURNING id")
        .bind(format!("Discovery Plan {tag}")).fetch_one(&f.owner).await.unwrap();

    // Eligible tenant: active, published store, approved KYC, active unexpired subscription, active product.
    let elig_user: Uuid = sqlx::query_scalar("INSERT INTO users (email,password_hash,full_name,role) VALUES ($1,'x','Eligible','merchant_owner') RETURNING id")
        .bind(format!("disc-ok-{tag}@t.test")).fetch_one(&f.owner).await.unwrap();
    let elig_store_slug = format!("st-ok-{short}");
    let elig_tenant: Uuid = sqlx::query_scalar("INSERT INTO tenants (name, slug, owner_user_id, status) VALUES ($1,$2,$3,'active') RETURNING id")
        .bind(format!("Disc Store {tag}")).bind(&elig_store_slug).bind(elig_user).fetch_one(&f.owner).await.unwrap();
    sqlx::query("INSERT INTO stores (tenant_id, name, tagline, is_published, contact_email) VALUES ($1,$2,'Public tagline',true,'private-owner@example.test')")
        .bind(elig_tenant).bind(format!("Disc Store {tag}")).execute(&f.owner).await.unwrap();
    sqlx::query("INSERT INTO merchant_verifications (tenant_id, status, business_setup) VALUES ($1,'approved','online_only')")
        .bind(elig_tenant).execute(&f.owner).await.unwrap();
    sqlx::query("INSERT INTO subscriptions (tenant_id, plan_id, status, period_start, period_end, amount) VALUES ($1,$2,'active',current_date - 1,current_date + 30,299)")
        .bind(elig_tenant).bind(plan_id).execute(&f.owner).await.unwrap();
    let cat_on_slug = format!("cat-on-{short}");
    let cat_off_slug = format!("cat-off-{short}");
    let cat_on: Uuid = sqlx::query_scalar("INSERT INTO categories (tenant_id, name, slug, active) VALUES ($1,'Active Cat',$2,true) RETURNING id")
        .bind(elig_tenant).bind(&cat_on_slug).fetch_one(&f.owner).await.unwrap();
    let cat_off: Uuid = sqlx::query_scalar("INSERT INTO categories (tenant_id, name, slug, active) VALUES ($1,'Hidden Cat',$2,false) RETURNING id")
        .bind(elig_tenant).bind(&cat_off_slug).fetch_one(&f.owner).await.unwrap();
    let p_on_slug = format!("p-on-{short}");
    let p_offcat_slug = format!("p-offcat-{short}");
    let p_on: Uuid = sqlx::query_scalar("INSERT INTO products (tenant_id, category_id, name, slug, description, image_urls, attributes, status, inventory_method, pricing_method) VALUES ($1,$2,$3,$4,'Public description',ARRAY['https://example.test/a.png'],'{\"color\":\"red\"}'::jsonb,'active','none','manual') RETURNING id")
        .bind(elig_tenant).bind(cat_on).bind(format!("{q} eligible")).bind(&p_on_slug).fetch_one(&f.owner).await.unwrap();
    let p_offcat: Uuid = sqlx::query_scalar("INSERT INTO products (tenant_id, category_id, name, slug, status, inventory_method, pricing_method) VALUES ($1,$2,$3,$4,'active','none','manual') RETURNING id")
        .bind(elig_tenant).bind(cat_off).bind(format!("{q} inactive category")).bind(&p_offcat_slug).fetch_one(&f.owner).await.unwrap();
    sqlx::query("INSERT INTO product_variants (tenant_id, product_id, sku, name, selling_price, cost_price) VALUES ($1,$2,$3,'Default',100,55)")
        .bind(elig_tenant).bind(p_on).bind(format!("SKU-ON-{short}")).execute(&f.owner).await.unwrap();
    sqlx::query("INSERT INTO product_variants (tenant_id, product_id, sku, name, selling_price, cost_price) VALUES ($1,$2,$3,'Default',200,95)")
        .bind(elig_tenant).bind(p_offcat).bind(format!("SKU-OFF-{short}")).execute(&f.owner).await.unwrap();

    // Ineligible combinations: each has an active product with the same searchable prefix.
    let specs: Vec<(&str, &str, bool, &str, Option<i64>, &str)> = vec![
        ("unpub", "active", false, "approved", Some(30), "active"),
        ("unverified", "active", true, "pending_review", Some(30), "active"),
        ("expired", "active", true, "approved", Some(-1), "active"),
        ("nosub", "active", true, "approved", None, "active"),
        ("inactivetenant", "pending", true, "approved", Some(30), "active"),
        ("draft", "active", true, "approved", Some(30), "draft"),
    ];
    let mut hidden: Vec<(String, String)> = vec![];
    for (label, tenant_status, published, verification_status, sub_days, product_status) in specs {
        let u: Uuid = sqlx::query_scalar("INSERT INTO users (email,password_hash,full_name,role) VALUES ($1,'x','Hidden Owner','merchant_owner') RETURNING id")
            .bind(format!("disc-{label}-{short}@t.test")).fetch_one(&f.owner).await.unwrap();
        let store_slug = format!("st-{label}-{short}");
        let t: Uuid = sqlx::query_scalar("INSERT INTO tenants (name, slug, owner_user_id, status) VALUES ($1,$2,$3,$4) RETURNING id")
            .bind(format!("Hidden {label} {tag}")).bind(&store_slug).bind(u).bind(tenant_status).fetch_one(&f.owner).await.unwrap();
        sqlx::query("INSERT INTO stores (tenant_id, name, is_published) VALUES ($1,$2,$3)")
            .bind(t).bind(format!("Hidden {label} {tag}")).bind(published).execute(&f.owner).await.unwrap();
        sqlx::query("INSERT INTO merchant_verifications (tenant_id, status, business_setup) VALUES ($1,$2,'online_only')")
            .bind(t).bind(verification_status).execute(&f.owner).await.unwrap();
        if let Some(days) = sub_days {
            sqlx::query("INSERT INTO subscriptions (tenant_id, plan_id, status, period_start, period_end, amount) VALUES ($1,$2,'active',current_date - 30,current_date + $3,299)")
                .bind(t).bind(plan_id).bind(days as i32).execute(&f.owner).await.unwrap();
        }
        let product_slug = format!("p-{label}-{short}");
        let p: Uuid = sqlx::query_scalar("INSERT INTO products (tenant_id, name, slug, status, inventory_method, pricing_method) VALUES ($1,$2,$3,$4,'none','manual') RETURNING id")
            .bind(t).bind(format!("{q} {label}")).bind(&product_slug).bind(product_status).fetch_one(&f.owner).await.unwrap();
        sqlx::query("INSERT INTO product_variants (tenant_id, product_id, sku, name, selling_price, cost_price) VALUES ($1,$2,$3,'Default',150,70)")
            .bind(t).bind(p).bind(format!("SKU-{label}-{short}")).execute(&f.owner).await.unwrap();
        hidden.push((store_slug, product_slug));
    }

    // Raw table access without context sees nothing; the security-definer functions list only eligible stores.
    let direct: i64 = sqlx::query_scalar("SELECT count(*) FROM products WHERE name LIKE $1").bind(format!("%{tag}%")).fetch_one(&f.app).await.unwrap();
    assert_eq!(direct, 0, "app role without tenant context cannot read products directly");

    let ids: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM public_store_products($1::text, NULL::text, NULL::numeric, NULL::numeric, NULL::text, 'newest', 50, 0)")
        .bind(&q).fetch_all(&f.app).await.unwrap();
    let mut got = ids.clone(); got.sort();
    let mut expected = vec![p_on, p_offcat]; expected.sort();
    assert_eq!(got, expected, "only products from eligible stores (including uncategorised inactive-category product) are discoverable");
    let count: i64 = sqlx::query_scalar("SELECT public_store_product_count($1::text, NULL::text, NULL::numeric, NULL::numeric, NULL::text)")
        .bind(&q).fetch_one(&f.app).await.unwrap();
    assert_eq!(count, 2);

    // Category filters ignore inactive categories and stay consistent between list and count.
    let filt_on: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM public_store_products($1::text, $2::text, NULL::numeric, NULL::numeric, NULL::text, 'newest', 50, 0)")
        .bind(&q).bind(&cat_on_slug).fetch_all(&f.app).await.unwrap();
    assert_eq!(filt_on, vec![p_on]);
    let count_on: i64 = sqlx::query_scalar("SELECT public_store_product_count($1::text, $2::text, NULL::numeric, NULL::numeric, NULL::text)")
        .bind(&q).bind(&cat_on_slug).fetch_one(&f.app).await.unwrap();
    assert_eq!(count_on, 1);
    let filt_off: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM public_store_products($1::text, $2::text, NULL::numeric, NULL::numeric, NULL::text, 'newest', 50, 0)")
        .bind(&q).bind(&cat_off_slug).fetch_all(&f.app).await.unwrap();
    assert!(filt_off.is_empty(), "inactive category must not surface products via category filter");
    let count_off: i64 = sqlx::query_scalar("SELECT public_store_product_count($1::text, $2::text, NULL::numeric, NULL::numeric, NULL::text)")
        .bind(&q).bind(&cat_off_slug).fetch_one(&f.app).await.unwrap();
    assert_eq!(count_off, 0);

    // Store, price, and sort filters follow the same eligibility rules.
    let unpublished_slug = format!("st-unpub-{short}");
    let filt_hidden: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM public_store_products($1::text, NULL::text, NULL::numeric, NULL::numeric, $2::text, 'newest', 50, 0)")
        .bind(&q).bind(&unpublished_slug).fetch_all(&f.app).await.unwrap();
    assert!(filt_hidden.is_empty(), "unpublished store must not be discoverable");
    let count_hidden: i64 = sqlx::query_scalar("SELECT public_store_product_count($1::text, NULL::text, NULL::numeric, NULL::numeric, $2::text)")
        .bind(&q).bind(&unpublished_slug).fetch_one(&f.app).await.unwrap();
    assert_eq!(count_hidden, 0);
    let price_hi: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM public_store_products($1::text, NULL::text, 150::numeric, NULL::numeric, NULL::text, 'price_asc', 50, 0)")
        .bind(&q).fetch_all(&f.app).await.unwrap();
    assert_eq!(price_hi, vec![p_offcat]);
    let price_lo: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM public_store_products($1::text, NULL::text, NULL::numeric, 150::numeric, NULL::text, 'price_desc', 50, 0)")
        .bind(&q).fetch_all(&f.app).await.unwrap();
    assert_eq!(price_lo, vec![p_on]);
    let price_count: i64 = sqlx::query_scalar("SELECT public_store_product_count($1::text, NULL::text, 150::numeric, NULL::numeric, NULL::text)")
        .bind(&q).fetch_one(&f.app).await.unwrap();
    assert_eq!(price_count, 1);
    let cats: Vec<(String, String, i64)> = sqlx::query_as("SELECT name, slug, store_count FROM public_store_categories($1::text)")
        .bind(&elig_store_slug).fetch_all(&f.app).await.unwrap();
    assert_eq!(cats, vec![("Active Cat".to_string(), cat_on_slug.clone(), 1)], "categories of excluded/unpublished stores stay hidden");

    // Product detail exposes only public fields and hides ineligible stores entirely.
    let detail: Option<Value> = sqlx::query_scalar("SELECT public_store_product_detail($1::text,$2::text)")
        .bind(&elig_store_slug).bind(&p_on_slug).fetch_one(&f.app).await.unwrap();
    let d = detail.expect("eligible product detail must be returned");
    let mut keys: Vec<String> = d.as_object().unwrap().keys().cloned().collect(); keys.sort();
    assert_eq!(keys, vec!["attributes","category","description","id","images","name","slug","store","variants"]);
    let store_obj = d["store"].as_object().unwrap();
    let mut store_keys: Vec<&str> = store_obj.keys().map(|s| s.as_str()).collect(); store_keys.sort();
    assert_eq!(store_keys, vec!["description","logo_url","name","slug","tagline"]);
    let variant_obj = d["variants"][0].as_object().unwrap();
    let mut variant_keys: Vec<&str> = variant_obj.keys().map(|s| s.as_str()).collect(); variant_keys.sort();
    assert_eq!(variant_keys, vec!["id","image_url","in_stock","name","options","price","sku"]);
    let raw = d.to_string();
    for private in ["tenant_id", "cost_price", "private-owner@example.test", "markup_value", "owner_user_id", "contact_number"] {
        assert!(!raw.contains(private), "public detail must not expose {private}");
    }
    let hidden_detail: Option<Value> = sqlx::query_scalar("SELECT public_store_product_detail($1::text,$2::text)")
        .bind(&unpublished_slug).bind(format!("p-unpub-{short}")).fetch_one(&f.app).await.unwrap();
    assert!(hidden_detail.is_none(), "unpublished store detail must be hidden");
    for (store_slug, product_slug) in &hidden {
        let det: Option<Value> = sqlx::query_scalar("SELECT public_store_product_detail($1::text,$2::text)")
            .bind(store_slug).bind(product_slug).fetch_one(&f.app).await.unwrap();
        assert!(det.is_none(), "ineligible store/product {store_slug}/{product_slug} must not be returned");
    }
}
