//! Runtime flow tests for scheduled workers and state transitions that are awkward to reach over HTTP:
//! subscription expiry (renewal-aware plan recomputation, notifications) and the 7-day KYC deadline worker.
//! Needs TEST_OWNER_URL (owner role) and TEST_APP_URL (restricted application role), same as rls.rs.
use sqlx::{postgres::PgPoolOptions, PgPool};
use std::sync::Arc;
use tindahub::{
    config::Config,
    modules::{subscriptions, verification},
    ratelimit::RateLimiter,
    state::AppState,
};
use uuid::Uuid;

fn owner_url() -> String {
    std::env::var("TEST_OWNER_URL").unwrap_or_else(|_| "postgres://tindahub_owner:owner_dev_pw@localhost:5432/tindahub_test".into())
}
fn app_url() -> String {
    std::env::var("TEST_APP_URL").unwrap_or_else(|_| "postgres://tindahub_app:app_dev_pw@localhost:5432/tindahub_test".into())
}

async fn state() -> (PgPool, AppState) {
    let owner = PgPoolOptions::new().max_connections(4).connect(&owner_url()).await.unwrap();
    sqlx::migrate!("./migrations").run(&owner).await.unwrap();
    let app = PgPoolOptions::new().max_connections(4).connect(&app_url()).await.unwrap();
    let cfg = Config {
        public_base_url: "http://localhost:5173".into(),
        verification_dir: std::env::temp_dir().join("tindahub-flows-verification").to_string_lossy().to_string(),
        smtp: None,
        paymongo_base: "http://127.0.0.1:9".into(),
        paymongo_version: "v1".into(),
        database_url: app_url(),
        migrate_url: None,
        bind: "127.0.0.1:0".into(),
        prod: false,
        cookie_secure: false,
        allowed_origins: vec!["http://localhost:5173".into()],
        trust_proxy: false,
        upload_dir: std::env::temp_dir().join("tindahub-flows-uploads").to_string_lossy().to_string(),
        frontend_dist: None,
        session_ttl_hours: 8,
        session_idle_minutes: 120,
        mfa_key: [0u8; 32],
        require_admin_mfa: false,
        pg_dump: "pg_dump".into(),
        backup_dir: std::env::temp_dir().join("tindahub-flows-backups").to_string_lossy().to_string(),
        backup_url: None,
        login_rate_per_min: 1000,
        api_rate_per_min: 10000,
    };
    let st = AppState {
        pool: app,
        cfg: Arc::new(cfg),
        limiter: Arc::new(RateLimiter::new()),
        dummy_hash: Arc::new("unused".into()),
        http: reqwest::Client::new(),
    };
    (owner, st)
}

async fn plan(owner: &PgPool, name: &str, price: &str) -> Uuid {
    sqlx::query_scalar("INSERT INTO subscription_plans (name, price) VALUES ($1, $2::numeric) RETURNING id")
        .bind(name)
        .bind(price)
        .fetch_one(owner)
        .await
        .unwrap()
}

async fn merchant(owner: &PgPool, tag: &str, label: &str) -> (Uuid, Uuid) {
    let user: Uuid = sqlx::query_scalar(
        "INSERT INTO users (email, password_hash, full_name, role) VALUES ($1,'x','Owner','merchant_owner') RETURNING id",
    )
    .bind(format!("{label}-{tag}@flow.test"))
    .fetch_one(owner)
    .await
    .unwrap();
    let tenant: Uuid = sqlx::query_scalar(
        "INSERT INTO tenants (name, slug, owner_user_id, status) VALUES ($1,$2,$3,'active') RETURNING id",
    )
    .bind(format!("Flow {label}"))
    .bind(format!("flow-{label}-{}", &tag[..10]))
    .bind(user)
    .fetch_one(owner)
    .await
    .unwrap();
    (user, tenant)
}

async fn supplier_user(owner: &PgPool, tag: &str, label: &str) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO users (email, password_hash, full_name, role, status) VALUES ($1,'x','Supplier','supplier','active') RETURNING id",
    )
    .bind(format!("{label}-{tag}@flow.test"))
    .fetch_one(owner)
    .await
    .unwrap()
}

#[tokio::test]
async fn expiry_worker_preserves_renewal_plan_and_notifies_owner() {
    let (owner, st) = state().await;
    let tag = Uuid::new_v4().simple().to_string();
    let plan_a = plan(&owner, &format!("Flow A {tag}"), "299").await;
    let plan_b = plan(&owner, &format!("Flow B {tag}"), "599").await;
    let (owner_u, tenant) = merchant(&owner, &tag, "renewal").await;
    let (owner2, tenant2) = merchant(&owner, &tag, "lapsed").await;

    // Tenant with an expired subscription AND a still-active renewal on a different plan.
    let old: Uuid = sqlx::query_scalar(
        "INSERT INTO subscriptions (tenant_id, plan_id, status, period_start, period_end, amount) \
         VALUES ($1,$2,'active', current_date - 40, current_date - 1, 299) RETURNING id",
    )
    .bind(tenant)
    .bind(plan_a)
    .fetch_one(&owner)
    .await
    .unwrap();
    let renewal: Uuid = sqlx::query_scalar(
        "INSERT INTO subscriptions (tenant_id, plan_id, status, period_start, period_end, amount) \
         VALUES ($1,$2,'active', current_date, current_date + 30, 599) RETURNING id",
    )
    .bind(tenant)
    .bind(plan_b)
    .fetch_one(&owner)
    .await
    .unwrap();
    sqlx::query("UPDATE tenants SET plan_id=$2 WHERE id=$1").bind(tenant).bind(plan_b).execute(&owner).await.unwrap();

    // Tenant whose only subscription has lapsed.
    let lapsed: Uuid = sqlx::query_scalar(
        "INSERT INTO subscriptions (tenant_id, plan_id, status, period_start, period_end, amount) \
         VALUES ($1,$2,'active', current_date - 40, current_date - 1, 299) RETURNING id",
    )
    .bind(tenant2)
    .bind(plan_a)
    .fetch_one(&owner)
    .await
    .unwrap();
    sqlx::query("UPDATE tenants SET plan_id=$2 WHERE id=$1").bind(tenant2).bind(plan_a).execute(&owner).await.unwrap();

    let expired = subscriptions::expire_stale(&st).await.unwrap();
    assert!(expired >= 2, "expected at least the two fixture subscriptions to expire, got {expired}");

    let old_status: String = sqlx::query_scalar("SELECT status FROM subscriptions WHERE id=$1").bind(old).fetch_one(&owner).await.unwrap();
    assert_eq!(old_status, "expired");
    let renewal_status: String = sqlx::query_scalar("SELECT status FROM subscriptions WHERE id=$1").bind(renewal).fetch_one(&owner).await.unwrap();
    assert_eq!(renewal_status, "active", "the unexpired renewal must stay active");

    let plan_now: Option<Uuid> = sqlx::query_scalar("SELECT plan_id FROM tenants WHERE id=$1").bind(tenant).fetch_one(&owner).await.unwrap();
    assert_eq!(plan_now, Some(plan_b), "tenant plan must stay on the active renewal's plan");

    let hist: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM subscription_status_history WHERE subscription_id=$1 AND from_status='active' AND to_status='expired' AND reason='subscription period ended'",
    )
    .bind(old)
    .fetch_one(&owner)
    .await
    .unwrap();
    assert_eq!(hist, 1, "expiry must be recorded in status history exactly once");

    let notif: (String, Option<String>, Option<Uuid>) = sqlx::query_as(
        "SELECT title, link, tenant_id FROM notifications WHERE user_id=$1 AND kind='subscription' AND title='Subscription expired'",
    )
    .bind(owner_u)
    .fetch_one(&owner)
    .await
    .unwrap();
    assert_eq!(notif.0, "Subscription expired");
    assert_eq!(notif.1.as_deref(), Some("/app/subscription"));
    assert_eq!(notif.2, Some(tenant));

    let lapsed_status: String = sqlx::query_scalar("SELECT status FROM subscriptions WHERE id=$1").bind(lapsed).fetch_one(&owner).await.unwrap();
    assert_eq!(lapsed_status, "expired");
    let plan2: Option<Uuid> = sqlx::query_scalar("SELECT plan_id FROM tenants WHERE id=$1").bind(tenant2).fetch_one(&owner).await.unwrap();
    assert!(plan2.is_none(), "a lapsed tenant with no remaining active subscription must have plan_id cleared");
    let n2: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM notifications WHERE user_id=$1 AND kind='subscription' AND title='Subscription expired' AND link='/app/subscription'",
    )
    .bind(owner2)
    .fetch_one(&owner)
    .await
    .unwrap();
    assert_eq!(n2, 1);

    // The worker is idempotent: a second pass must not re-expire or re-notify.
    subscriptions::expire_stale(&st).await.unwrap();
    let n2_again: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM notifications WHERE user_id=$1 AND kind='subscription' AND title='Subscription expired'",
    )
    .bind(owner2)
    .fetch_one(&owner)
    .await
    .unwrap();
    assert_eq!(n2_again, 1);
    let plan_still: Option<Uuid> = sqlx::query_scalar("SELECT plan_id FROM tenants WHERE id=$1").bind(tenant).fetch_one(&owner).await.unwrap();
    assert_eq!(plan_still, Some(plan_b));

    // Paid-feature gate follows the stored subscription state.
    assert!(subscriptions::is_active(&st.pool, tenant).await);
    assert!(!subscriptions::is_active(&st.pool, tenant2).await);
}

#[tokio::test]
async fn deadline_worker_closes_expired_more_info_and_notifies() {
    let (owner, st) = state().await;
    let tag = Uuid::new_v4().simple().to_string();

    let (m_owner, m_tenant) = merchant(&owner, &tag, "deadline-m").await;
    let m_vid: Uuid = sqlx::query_scalar(
        "INSERT INTO merchant_verifications (tenant_id, status, business_name, decision_reason, more_info_requested_at, more_info_deadline_at) \
         VALUES ($1,'requires_resubmission','Expired Merchant','need clearer ID', now() - interval '8 days', now() - interval '1 day') RETURNING id",
    )
    .bind(m_tenant)
    .fetch_one(&owner)
    .await
    .unwrap();

    let (_m2_owner, m2_tenant) = merchant(&owner, &tag, "deadline-m2").await;
    let m2_vid: Uuid = sqlx::query_scalar(
        "INSERT INTO merchant_verifications (tenant_id, status, business_name, decision_reason, more_info_requested_at, more_info_deadline_at) \
         VALUES ($1,'requires_resubmission','Future Merchant','need clearer ID', now(), now() + interval '3 days') RETURNING id",
    )
    .bind(m2_tenant)
    .fetch_one(&owner)
    .await
    .unwrap();

    let s_user = supplier_user(&owner, &tag, "deadline-s").await;
    let s_vid: Uuid = sqlx::query_scalar(
        "INSERT INTO supplier_verifications (supplier_id, status, business_name, business_setup, decision_reason, more_info_requested_at, more_info_deadline_at) \
         VALUES ($1,'requires_resubmission','Expired Supplier','online_only','need clearer permit', now() - interval '8 days', now() - interval '1 day') RETURNING id",
    )
    .bind(s_user)
    .fetch_one(&owner)
    .await
    .unwrap();

    let s2_user = supplier_user(&owner, &tag, "deadline-s2").await;
    let s2_vid: Uuid = sqlx::query_scalar(
        "INSERT INTO supplier_verifications (supplier_id, status, business_name, business_setup, decision_reason, more_info_requested_at, more_info_deadline_at) \
         VALUES ($1,'requires_resubmission','Future Supplier','online_only','need clearer permit', now(), now() + interval '3 days') RETURNING id",
    )
    .bind(s2_user)
    .fetch_one(&owner)
    .await
    .unwrap();

    let closed = verification::expire_more_info(&st).await.unwrap();
    assert!(closed >= 2, "expected the two expired applications to be closed, got {closed}");

    let (status, closed_reason): (String, Option<String>) = sqlx::query_as("SELECT status, closed_reason FROM merchant_verifications WHERE id=$1")
        .bind(m_vid)
        .fetch_one(&owner)
        .await
        .unwrap();
    assert_eq!(status, "incomplete");
    assert_eq!(closed_reason.as_deref(), Some("more_info_deadline_passed"));
    let hist: (Option<String>, String, Option<String>) = sqlx::query_as(
        "SELECT from_status, to_status, reason FROM verification_status_history WHERE verification_id=$1 ORDER BY id DESC LIMIT 1",
    )
    .bind(m_vid)
    .fetch_one(&owner)
    .await
    .unwrap();
    assert_eq!(hist.0.as_deref(), Some("requires_resubmission"));
    assert_eq!(hist.1, "incomplete");
    assert_eq!(hist.2.as_deref(), Some("7-day deadline passed"));
    let notif: (String, Option<String>, Option<Uuid>) = sqlx::query_as(
        "SELECT title, link, tenant_id FROM notifications WHERE user_id=$1 AND kind='verification' AND title='Verification request expired'",
    )
    .bind(m_owner)
    .fetch_one(&owner)
    .await
    .unwrap();
    assert_eq!(notif.1.as_deref(), Some("/app/verification"));
    assert_eq!(notif.2, Some(m_tenant));

    let (status2, closed2): (String, Option<String>) = sqlx::query_as("SELECT status, closed_reason FROM merchant_verifications WHERE id=$1")
        .bind(m2_vid)
        .fetch_one(&owner)
        .await
        .unwrap();
    assert_eq!(status2, "requires_resubmission", "applications inside the 7-day window must stay open");
    assert!(closed2.is_none());

    let (s_status, s_closed): (String, Option<String>) = sqlx::query_as("SELECT status, closed_reason FROM supplier_verifications WHERE id=$1")
        .bind(s_vid)
        .fetch_one(&owner)
        .await
        .unwrap();
    assert_eq!(s_status, "incomplete");
    assert_eq!(s_closed.as_deref(), Some("more_info_deadline_passed"));
    let s_hist: (Option<String>, String, Option<String>) = sqlx::query_as(
        "SELECT from_status, to_status, reason FROM supplier_verification_status_history WHERE verification_id=$1 ORDER BY id DESC LIMIT 1",
    )
    .bind(s_vid)
    .fetch_one(&owner)
    .await
    .unwrap();
    assert_eq!(s_hist.0.as_deref(), Some("requires_resubmission"));
    assert_eq!(s_hist.1, "incomplete");
    assert_eq!(s_hist.2.as_deref(), Some("7-day deadline passed"));
    let s_notif: (String, Option<String>) = sqlx::query_as(
        "SELECT title, link FROM notifications WHERE user_id=$1 AND kind='verification' AND title='Verification request expired'",
    )
    .bind(s_user)
    .fetch_one(&owner)
    .await
    .unwrap();
    assert_eq!(s_notif.1.as_deref(), Some("/supplier/verification"));

    let (s2_status, _): (String, Option<String>) = sqlx::query_as("SELECT status, closed_reason FROM supplier_verifications WHERE id=$1")
        .bind(s2_vid)
        .fetch_one(&owner)
        .await
        .unwrap();
    assert_eq!(s2_status, "requires_resubmission");

    // Idempotent: a second pass must not duplicate history rows or notifications.
    verification::expire_more_info(&st).await.unwrap();
    let hist_count: i64 = sqlx::query_scalar("SELECT count(*) FROM verification_status_history WHERE verification_id=$1 AND to_status='incomplete'")
        .bind(m_vid)
        .fetch_one(&owner)
        .await
        .unwrap();
    assert_eq!(hist_count, 1);
    let notif_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM notifications WHERE user_id=$1 AND title='Verification request expired'",
    )
    .bind(m_owner)
    .fetch_one(&owner)
    .await
    .unwrap();
    assert_eq!(notif_count, 1);
}
