//! Merchant self-serve subscriptions. A checkout is only activated after the backend
//! verifies the PayMongo checkout session (webhook or direct pull); the browser never
//! decides that a payment succeeded.
use super::{common::*, paymongo as pm};
use crate::{audit, auth::Auth, db::{self, DbCtx, Tx}, error::*, security as sec, state::AppState};
use axum::{
    body::Bytes,
    extract::State,
    http::HeaderMap,
    routing::{get, post},
    Json, Router,
};
use chrono::{Months, NaiveDate, Utc};
use rust_decimal::Decimal;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::PgPool;
use uuid::Uuid;

fn admin_ctx() -> DbCtx {
    DbCtx { user_id: None, role: "platform_admin".into(), tenant_id: None, supplier_id: None }
}
fn svc(tenant: Option<Uuid>) -> DbCtx {
    DbCtx { user_id: None, role: "service".into(), tenant_id: tenant, supplier_id: None }
}
fn owner(a: &Auth) -> AppResult<Uuid> {
    a.require_role(&["merchant_owner"])?;
    a.tenant_id()
}

/// Used by other modules to restrict paid features after expiry.
pub async fn is_active(pool: &PgPool, tenant: Uuid) -> bool {
    let Ok(mut tx) = db::begin(pool, &svc(Some(tenant))).await else { return false };
    let ok: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM subscriptions WHERE tenant_id = $1 AND status = 'active' AND period_end >= current_date)",
    )
    .bind(tenant)
    .fetch_one(&mut *tx)
    .await
    .unwrap_or(false);
    let _ = tx.commit().await;
    ok
}

async fn load_creds(st: &AppState, tx: &mut Tx) -> AppResult<pm::Creds> {
    let row: Option<(String, Option<String>, bool)> = sqlx::query_as(
        "SELECT secret_key_enc, webhook_secret_enc, live_mode FROM platform_payment_credentials",
    )
    .fetch_optional(&mut **tx)
    .await?;
    let (s, w, live) = row.ok_or_else(|| conflict("Platform subscription payments are not configured yet"))?;
    Ok(pm::Creds {
        secret: sec::decrypt_secret(&st.cfg.mfa_key, &s)?,
        webhook_secret: w.map(|w| sec::decrypt_secret(&st.cfg.mfa_key, &w)).transpose()?,
        live,
    })
}

fn paid_tuple(v: &Value) -> Option<(String, Option<i64>)> {
    let (paid, id, amount) = pm::session_paid(v);
    if paid { Some((id.unwrap_or_default(), amount)) } else { None }
}

fn add_period(start: NaiveDate, interval: &str, periods: u32) -> AppResult<NaiveDate> {
    let months = if interval == "yearly" { 12 * periods } else { periods };
    start
        .checked_add_months(Months::new(months))
        .and_then(|d| d.pred_opt())
        .ok_or_else(|| invalid("Invalid subscription period"))
}
async fn cancel_checkout(st: &AppState, tenant: Uuid, checkout_id: Uuid) {
    if let Ok(mut tx) = db::begin(&st.pool, &svc(Some(tenant))).await {
        let _ = sqlx::query("UPDATE subscription_checkouts SET status='cancelled', cancelled_at=now() WHERE id=$1 AND status='pending'")
            .bind(checkout_id)
            .execute(&mut *tx)
            .await;
        let _ = tx.commit().await;
    }
}

async fn status(State(st): State<AppState>, a: Auth) -> AppResult<Json<Value>> {
    let tenant = owner(&a)?;
    let mut tx = db::begin(&st.pool, &a.db_ctx()).await?;
    let plans: Value = sqlx::query_scalar(
        "SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'description',description,'price',price,'billing_interval',billing_interval,'max_products',max_products,'max_staff',max_staff) ORDER BY price), '[]') FROM subscription_plans WHERE active",
    )
    .fetch_one(&mut *tx)
    .await?;
    let current: Value = sqlx::query_scalar(
        "SELECT coalesce((SELECT jsonb_build_object('id',s.id,'plan_id',s.plan_id,'plan',p.name,'status', CASE WHEN s.status='active' AND s.period_end < current_date THEN 'expired' ELSE s.status END,'period_start',s.period_start,'period_end',s.period_end,'amount',s.amount,'provider',s.provider,'reference',s.reference,'verified_at',s.verified_at) FROM subscriptions s JOIN subscription_plans p ON p.id=s.plan_id WHERE s.tenant_id=$1 ORDER BY CASE s.status WHEN 'active' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, s.period_end DESC LIMIT 1), 'null'::jsonb)",
    )
    .bind(tenant)
    .fetch_one(&mut *tx)
    .await?;
    let history: Value = sqlx::query_scalar(
        "SELECT coalesce(jsonb_agg(jsonb_build_object('from',from_status,'to',to_status,'at',at,'reason',reason) ORDER BY at DESC), '[]') FROM subscription_status_history WHERE tenant_id=$1",
    )
    .bind(tenant)
    .fetch_one(&mut *tx)
    .await?;
    let checkouts: Value = sqlx::query_scalar(
        "SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'plan',(SELECT name FROM subscription_plans WHERE id=plan_id),'amount',amount,'status',status,'checkout_url',checkout_url,'created_at',created_at) ORDER BY created_at DESC), '[]') FROM (SELECT * FROM subscription_checkouts WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 10) c",
    )
    .bind(tenant)
    .fetch_one(&mut *tx)
    .await?;
    let approved: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM merchant_verifications WHERE tenant_id=$1 AND status='approved')")
        .bind(tenant)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;

    let mut atx = db::begin(&st.pool, &admin_ctx()).await?;
    let payment: Value = sqlx::query_scalar(
        "SELECT CASE WHEN EXISTS (SELECT 1 FROM platform_payment_credentials) THEN jsonb_build_object('configured',true,'live_mode',live_mode,'webhook_configured',webhook_secret_enc IS NOT NULL) ELSE jsonb_build_object('configured',false) END FROM (SELECT true) x LEFT JOIN platform_payment_credentials ON true LIMIT 1",
    )
    .fetch_one(&mut *atx)
    .await?;
    atx.commit().await?;
    let webhook_url = format!("{}/api/v1/webhooks/paymongo/subscription", st.cfg.public_base_url);
    Ok(Json(json!({
        "plans": plans, "current": current, "history": history, "checkouts": checkouts,
        "eligible": approved,
        "active": current.get("status").and_then(|v| v.as_str()) == Some("active"),
        "payment": payment, "webhook_url": webhook_url,
    })))
}

#[derive(Deserialize)]
struct CheckoutReq { plan_id: Uuid, periods: Option<u32>, payment_method: Option<String> }

async fn checkout(State(st): State<AppState>, a: Auth, Json(b): Json<CheckoutReq>) -> AppResult<Json<Value>> {
    let tenant = owner(&a)?;
    let periods = b.periods.unwrap_or(1);
    if !(1..=36).contains(&periods) {
        return Err(invalid("Billing periods must be between 1 and 36"));
    }
    let method = b.payment_method.as_deref().unwrap_or("card");
    let pm_method = match method {
        "card" => "card",
        "gcash" => "gcash",
        "maya" => "paymaya",
        _ => return Err(invalid("Choose card, GCash or Maya as the payment method")),
    };
    let mut tx = db::begin(&st.pool, &a.db_ctx()).await?;
    let approved: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM merchant_verifications WHERE tenant_id=$1 AND status='approved')")
        .bind(tenant)
        .fetch_one(&mut *tx)
        .await?;
    if !approved {
        return Err(forbidden("Your business must be verified before subscribing"));
    }
    let (price, interval, active): (Decimal, String, bool) = sqlx::query_as(
        "SELECT price, billing_interval, active FROM subscription_plans WHERE id=$1",
    )
    .bind(b.plan_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| invalid("Unknown plan"))?;
    if !active {
        return Err(conflict("That plan is not available"));
    }
    // Match the renewal start that activation will use so the checkout description is accurate.
    let existing_end: Option<NaiveDate> = sqlx::query_scalar(
        "SELECT max(period_end) FROM subscriptions WHERE tenant_id=$1 AND status='active' AND period_end >= current_date",
    )
    .bind(tenant)
    .fetch_one(&mut *tx)
    .await?;
    let start = existing_end
        .map(|d| d + chrono::Days::new(1))
        .unwrap_or_else(|| Utc::now().date_naive());
    let end = add_period(start, &interval, periods)?;
    let amount = price * Decimal::from(periods);
    let (name, email): (String, String) =
        sqlx::query_as("SELECT full_name, email FROM users WHERE id=$1")
            .bind(a.user.id)
            .fetch_one(&mut *tx)
            .await?;
    tx.commit().await?;

    // Load platform credentials before creating a checkout row so a missing/invalid configuration
    // never leaves a dangling pending checkout in the merchant's history.
    let mut atx = db::begin(&st.pool, &admin_ctx()).await?;
    let creds = load_creds(&st, &mut atx).await?;
    atx.commit().await?;

    let mut tx = db::begin(&st.pool, &a.db_ctx()).await?;
    let cid: Uuid = sqlx::query_scalar(
        "INSERT INTO subscription_checkouts (tenant_id, plan_id, periods, amount) VALUES ($1,$2,$3,$4) RETURNING id",
    )
    .bind(tenant)
    .bind(b.plan_id)
    .bind(periods as i32)
    .bind(amount)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;

    let base = &st.cfg.public_base_url;
    let body = json!({ "data": { "attributes": {
        "line_items": [{ "currency": "PHP", "amount": pm::centavos(amount), "name": format!("TindaHUB {interval} subscription"), "quantity": 1, "description": format!("{periods} billing period(s), {start} to {end}") }],
        "payment_method_types": [pm_method],
        "success_url": format!("{base}/app/subscription?verify=1&checkout={cid}"),
        "cancel_url": format!("{base}/app/subscription?cancelled=1"),
        "description": "TindaHUB subscription",
        "reference_number": cid.to_string(),
        "send_email_receipt": false,
        "billing": { "name": name, "email": email },
        "metadata": { "checkout_id": cid.to_string(), "tenant_id": tenant.to_string() },
    } } });
    let v = match pm::pm_call(
        &st,
        &creds,
        reqwest::Method::POST,
        &format!("/{}/checkout_sessions", st.cfg.paymongo_version),
        Some(body),
    )
    .await
    {
        Ok(v) => v,
        Err(e) => {
            cancel_checkout(&st, tenant, cid).await;
            return Err(e);
        }
    };
    let Some(session_id) = v["data"]["id"].as_str().map(|s| s.to_string()) else {
        cancel_checkout(&st, tenant, cid).await;
        return Err(conflict("PayMongo returned an unexpected response"));
    };
    let Some(url) = v["data"]["attributes"]["checkout_url"].as_str().map(|s| s.to_string()) else {
        cancel_checkout(&st, tenant, cid).await;
        return Err(conflict("PayMongo returned an unexpected response"));
    };
    let mut tx = db::begin(&st.pool, &svc(Some(tenant))).await?;
    sqlx::query("UPDATE subscription_checkouts SET provider_ref=$2, checkout_url=$3 WHERE id=$1")
        .bind(cid)
        .bind(&session_id)
        .bind(&url)
        .execute(&mut *tx)
        .await?;
    audit::log_raw(
        &mut tx, Some(a.user.id), Some("merchant_owner"), Some(tenant),
        "subscription.checkout_created", "subscription_checkout", Some(&cid.to_string()),
        json!({ "plan_id": b.plan_id, "amount": amount, "session": session_id }), a.ip.as_deref(),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "checkout_url": url, "checkout_id": cid, "amount": amount, "status": "pending" })))
}

#[derive(PartialEq, Eq)]
enum Activation {
    Activated,
    Skipped,
    AmountMismatch,
}

/// Settles a checkout inside the caller's admin transaction. Shared by direct verification
/// and the PayMongo webhook so event recording and activation commit or roll back together.
#[allow(clippy::too_many_arguments)]
async fn activate_tx(
    tx: &mut Tx,
    st: &AppState,
    checkout_id: Uuid,
    event_id: Option<&str>,
    verifier: Option<Uuid>,
    ip: Option<&str>,
    paid: Option<(String, Option<i64>)>,
) -> AppResult<Activation> {
    let Some((payment_ref, amount_cents)) = paid else { return Ok(Activation::Skipped) };
    let row: Option<(Uuid, Uuid, String, Decimal, String, String)> = sqlx::query_as(
        "SELECT c.tenant_id, c.plan_id, c.status, c.amount, p.billing_interval, c.provider FROM subscription_checkouts c JOIN subscription_plans p ON p.id=c.plan_id WHERE c.id=$1 FOR UPDATE",
    )
    .bind(checkout_id)
    .fetch_optional(&mut **tx)
    .await?;
    let Some((tenant, plan_id, status, amount, interval, provider)) = row else { return Ok(Activation::Skipped) };
    // A locally "expired" checkout may still have been paid at PayMongo before the provider's
    // own session expiry; a verified payment is honoured. Cancelled checkouts are never revived.
    if !matches!(status.as_str(), "pending" | "expired") {
        return Ok(Activation::Skipped);
    }
    let expected = pm::centavos(amount);
    if amount_cents.map(|v| v < expected).unwrap_or(true) {
        audit::log_raw(
            tx, verifier, verifier.map(|_| "merchant_owner"), Some(tenant), "subscription.amount_mismatch",
            "subscription_checkout", Some(&checkout_id.to_string()),
            json!({ "expected_centavos": expected, "received_centavos": amount_cents }), ip,
        )
        .await?;
        return Ok(Activation::AmountMismatch);
    }
    let n = sqlx::query("UPDATE subscription_checkouts SET status='paid', paid_at=now(), verified_at=now(), provider_payment_id=$2 WHERE id=$1 AND status IN ('pending','expired')")
        .bind(checkout_id)
        .bind(&payment_ref)
        .execute(&mut **tx)
        .await?
        .rows_affected();
    if n == 0 {
        return Ok(Activation::Skipped);
    }
    sqlx::query(
        "INSERT INTO subscription_payments (checkout_id, tenant_id, provider, event_id, provider_payment_id, amount, status, detail) VALUES ($1,$2,$3,$4,$5,$6,'paid',$7) ON CONFLICT (provider, event_id) DO NOTHING",
    )
    .bind(checkout_id)
    .bind(tenant)
    .bind(&provider)
    .bind(event_id)
    .bind(&payment_ref)
    .bind(amount)
    .bind(json!({ "verified_by": verifier.map(|v| v.to_string()) }))
    .execute(&mut **tx)
    .await?;
    let periods: i32 = sqlx::query_scalar("SELECT periods FROM subscription_checkouts WHERE id=$1")
        .bind(checkout_id)
        .fetch_one(&mut **tx)
        .await?;
    // Renewals extend the current paid period instead of discarding remaining days.
    let existing_end: Option<NaiveDate> = sqlx::query_scalar(
        "SELECT max(period_end) FROM subscriptions WHERE tenant_id=$1 AND status='active' AND period_end >= current_date",
    )
    .bind(tenant)
    .fetch_one(&mut **tx)
    .await?;
    let start = existing_end
        .map(|d| d + chrono::Days::new(1))
        .unwrap_or_else(|| Utc::now().date_naive());
    let end = add_period(start, &interval, periods as u32)?;
    let live = creds_live(st, tx).await?;
    let sid: Uuid = sqlx::query_scalar(
        "INSERT INTO subscriptions (tenant_id, plan_id, status, period_start, period_end, amount, payment_method, reference, test_mode, provider, provider_ref, provider_payment_id, verified_at, activated_by) \
         VALUES ($1,$2,'active',$3,$4,$5,'paymongo',$6,$7,$8,$9,$10,now(),$11) RETURNING id",
    )
    .bind(tenant)
    .bind(plan_id)
    .bind(start)
    .bind(end)
    .bind(amount)
    .bind(&payment_ref)
    .bind(!live)
    .bind(&provider)
    .bind(&payment_ref)
    .bind(&payment_ref)
    .bind(verifier)
    .fetch_one(&mut **tx)
    .await?;
    sqlx::query("UPDATE subscription_checkouts SET subscription_id=$2 WHERE id=$1")
        .bind(checkout_id)
        .bind(sid)
        .execute(&mut **tx)
        .await?;
    sqlx::query("UPDATE tenants SET plan_id=$2 WHERE id=$1")
        .bind(tenant)
        .bind(plan_id)
        .execute(&mut **tx)
        .await?;
    sqlx::query("INSERT INTO subscription_status_history (tenant_id, subscription_id, from_status, to_status, actor_user_id, reason) VALUES ($1,$2,NULL,'active',$3,$4)")
        .bind(tenant)
        .bind(sid)
        .bind(verifier)
        .bind("payment verified by PayMongo")
        .execute(&mut **tx)
        .await?;
    let owner: Uuid = sqlx::query_scalar("SELECT owner_user_id FROM tenants WHERE id=$1")
        .bind(tenant)
        .fetch_one(&mut **tx)
        .await?;
    notify_user(tx, owner, Some(tenant), "subscription", "Subscription activated", &format!("Your plan is active until {end}"), "/app/subscription")
        .await?;
    audit::log_raw(
        tx, verifier, verifier.map(|_| "merchant_owner"), Some(tenant), "subscription.activated", "subscription",
        Some(&sid.to_string()), json!({ "checkout_id": checkout_id, "amount": amount, "event_id": event_id, "period_end": end }), ip,
    )
    .await?;
    Ok(Activation::Activated)
}

#[allow(clippy::too_many_arguments)]
async fn activate(
    st: &AppState,
    checkout_id: Uuid,
    event_id: Option<&str>,
    verifier: Option<Uuid>,
    ip: Option<&str>,
    paid: Option<(String, Option<i64>)>,
) -> AppResult<bool> {
    let mut tx = db::begin(&st.pool, &admin_ctx()).await?;
    match activate_tx(&mut tx, st, checkout_id, event_id, verifier, ip, paid).await? {
        Activation::Activated => {
            tx.commit().await?;
            Ok(true)
        }
        Activation::AmountMismatch => {
            // Persist the mismatch audit entry; the checkout stays pending for follow-up.
            tx.commit().await?;
            Ok(false)
        }
        Activation::Skipped => Ok(false),
    }
}

/// Reads live mode from the platform credential row inside the caller's admin transaction.
async fn creds_live(_st: &AppState, tx: &mut Tx) -> AppResult<bool> {
    Ok(sqlx::query_scalar::<_, bool>("SELECT live_mode FROM platform_payment_credentials")
        .fetch_optional(&mut **tx)
        .await?
        .unwrap_or(false))
}

#[derive(Deserialize)]
struct VerifyReq { checkout_id: Uuid }

async fn verify(State(st): State<AppState>, a: Auth, Json(b): Json<VerifyReq>) -> AppResult<Json<Value>> {
    let tenant = owner(&a)?;
    let mut tx = db::begin(&st.pool, &a.db_ctx()).await?;
    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT status, coalesce(provider_ref,'') FROM subscription_checkouts WHERE id=$1 AND tenant_id=$2",
    )
    .bind(b.checkout_id)
    .bind(tenant)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((status, session)) = row else { return Err(AppError::NotFound) };
    tx.commit().await?;
    if status == "paid" {
        return Ok(Json(json!({ "paid": true, "status": "paid" })));
    }
    if !matches!(status.as_str(), "pending" | "expired") || session.is_empty() {
        return Ok(Json(json!({ "paid": false, "status": status })));
    }
    let mut atx = db::begin(&st.pool, &admin_ctx()).await?;
    let creds = load_creds(&st, &mut atx).await?;
    atx.commit().await?;
    let v = pm::pm_call(
        &st,
        &creds,
        reqwest::Method::GET,
        &format!("/{}/checkout_sessions/{}", st.cfg.paymongo_version, session),
        None,
    )
    .await?;
    let paid = paid_tuple(&v["data"]);
    let ok = activate(&st, b.checkout_id, None, Some(a.user.id), a.ip.as_deref(), paid).await?;
    if ok {
        return Ok(Json(json!({ "paid": true, "status": "paid" })));
    }
    // A concurrent webhook may have settled the checkout between our read and activation.
    let mut atx = db::begin(&st.pool, &admin_ctx()).await?;
    let current: String = sqlx::query_scalar("SELECT status FROM subscription_checkouts WHERE id=$1")
        .bind(b.checkout_id)
        .fetch_one(&mut *atx)
        .await?;
    atx.commit().await?;
    Ok(Json(json!({ "paid": current == "paid", "status": current })))
}

async fn webhook(State(st): State<AppState>, headers: HeaderMap, body: Bytes) -> AppResult<Json<Value>> {
    let mut atx = db::begin(&st.pool, &admin_ctx()).await?;
    let creds = match load_creds(&st, &mut atx).await {
        Ok(c) => c,
        Err(AppError::Conflict(_)) => return Ok(Json(json!({ "ok": true, "configured": false }))),
        Err(e) => return Err(e),
    };
    atx.commit().await?;
    let secret = creds.webhook_secret.ok_or_else(|| bad("Webhook secret is not configured"))?;
    let sig = headers.get("paymongo-signature").and_then(|v| v.to_str().ok()).unwrap_or("");
    if !pm::verify_signature(&secret, sig, &body, creds.live, Utc::now().timestamp()) {
        return Err(bad("Invalid signature"));
    }
    let v: Value = serde_json::from_slice(&body).map_err(|_| bad("Invalid payload"))?;
    let (etype, event_id, session) = pm::parse_event(&v);
    if etype != "checkout_session.payment.paid" {
        return Ok(Json(json!({ "ok": true, "ignored": etype })));
    }
    let Some(session_id) = session["id"].as_str() else { return Ok(Json(json!({ "ok": true }))) };
    let paid = paid_tuple(&session);
    // Without payment details there is nothing to settle; leave the event unrecorded so a retry can succeed.
    if paid.is_none() {
        return Ok(Json(json!({ "ok": true, "pending": true })));
    }
    let mut tx = db::begin(&st.pool, &admin_ctx()).await?;
    let row: Option<(Uuid, Uuid, String)> = sqlx::query_as(
        "SELECT id, tenant_id, status FROM subscription_checkouts WHERE provider_ref=$1",
    )
    .bind(session_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((cid, tenant, status)) = row else { return Ok(Json(json!({ "ok": true }))) };
    if let Some(eid) = &event_id {
        let n = sqlx::query("INSERT INTO webhook_events (provider, event_id, tenant_id) VALUES ('paymongo_subscription', $1, $2) ON CONFLICT DO NOTHING")
            .bind(eid)
            .bind(tenant)
            .execute(&mut *tx)
            .await?
            .rows_affected();
        if n == 0 {
            tx.commit().await?;
            return Ok(Json(json!({ "ok": true, "duplicate": true })));
        }
    }
    // Event recording and activation share one transaction: if activation fails the event row
    // rolls back too, so PayMongo's retry is not mistaken for a duplicate.
    if matches!(status.as_str(), "pending" | "expired") {
        activate_tx(&mut tx, &st, cid, event_id.as_deref(), None, None, paid).await?;
    }
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct CredReq { secret_key: String, webhook_secret: Option<String> }

async fn creds_status(State(st): State<AppState>, a: Auth) -> AppResult<Json<Value>> {
    a.require_role(&["platform_admin"])?;
    let mut tx = db::begin(&st.pool, &admin_ctx()).await?;
    let v: Value = sqlx::query_scalar(
        "SELECT CASE WHEN EXISTS (SELECT 1 FROM platform_payment_credentials) THEN jsonb_build_object('configured',true,'live_mode',live_mode,'webhook_configured',webhook_secret_enc IS NOT NULL) ELSE jsonb_build_object('configured',false) END FROM (SELECT true) x LEFT JOIN platform_payment_credentials ON true LIMIT 1",
    )
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "payment": v, "webhook_url": format!("{}/api/v1/webhooks/paymongo/subscription", st.cfg.public_base_url) })))
}

async fn creds_save(State(st): State<AppState>, a: Auth, Json(b): Json<CredReq>) -> AppResult<Json<Value>> {
    a.require_role(&["platform_admin"])?;
    let key = b.secret_key.trim();
    let live = if key.starts_with("sk_live_") { true } else if key.starts_with("sk_test_") { false } else { return Err(invalid("The secret key must start with sk_test_ or sk_live_")) };
    if key.len() < 20 || key.len() > 200 || key.contains(char::is_whitespace) {
        return Err(invalid("That does not look like a PayMongo secret key"));
    }
    if live && !st.cfg.public_base_url.starts_with("https://") {
        return Err(conflict("Live keys require an HTTPS PUBLIC_BASE_URL"));
    }
    let wh = b.webhook_secret.as_deref().map(str::trim).filter(|w| !w.is_empty());
    if let Some(w) = wh {
        if !w.starts_with("whsk_") { return Err(invalid("The webhook secret must start with whsk_")); }
    }
    let enc = sec::encrypt_secret(&st.cfg.mfa_key, key)?;
    let wenc = wh.map(|w| sec::encrypt_secret(&st.cfg.mfa_key, w)).transpose()?;
    let mut tx = db::begin(&st.pool, &admin_ctx()).await?;
    sqlx::query("INSERT INTO platform_payment_credentials (secret_key_enc, webhook_secret_enc, live_mode) VALUES ($1,$2,$3) ON CONFLICT (id) DO UPDATE SET secret_key_enc=EXCLUDED.secret_key_enc, webhook_secret_enc=EXCLUDED.webhook_secret_enc, live_mode=EXCLUDED.live_mode, updated_at=now()")
        .bind(enc).bind(wenc).bind(live).execute(&mut *tx).await?;
    audit::log(&mut tx, &a, "subscription.paymongo_configured", "platform_payment_credentials", None, json!({ "live_mode": live, "webhook_secret_set": wh.is_some() })).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "live_mode": live })))
}

async fn creds_delete(State(st): State<AppState>, a: Auth) -> AppResult<Json<Value>> {
    a.require_role(&["platform_admin"])?;
    let mut tx = db::begin(&st.pool, &admin_ctx()).await?;
    sqlx::query("DELETE FROM platform_payment_credentials").execute(&mut *tx).await?;
    audit::log(&mut tx, &a, "subscription.paymongo_removed", "platform_payment_credentials", None, json!({})).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn expire_stale(st: &AppState) -> AppResult<i64> {
    let mut tx = db::begin(&st.pool, &admin_ctx()).await?;
    let rows: Vec<(Uuid, Uuid)> = sqlx::query_as(
        "SELECT id, tenant_id FROM subscriptions WHERE status='active' AND period_end < current_date FOR UPDATE",
    )
    .fetch_all(&mut *tx)
    .await?;
    let mut n = 0i64;
    for (id, tenant) in rows {
        sqlx::query("UPDATE subscriptions SET status='expired' WHERE id=$1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("INSERT INTO subscription_status_history (tenant_id, subscription_id, from_status, to_status, reason) VALUES ($1,$2,'active','expired','subscription period ended')")
            .bind(tenant)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        // A renewal may still be active for the same tenant: keep its plan, and only clear
        // tenants.plan_id when no unexpired active subscription remains.
        sqlx::query("UPDATE tenants SET plan_id = (SELECT s.plan_id FROM subscriptions s WHERE s.tenant_id=$1 AND s.status='active' AND s.period_end >= current_date ORDER BY s.period_end DESC, s.created_at DESC LIMIT 1) WHERE id=$1")
            .bind(tenant)
            .execute(&mut *tx)
            .await?;
        let owner: Option<Uuid> = sqlx::query_scalar("SELECT owner_user_id FROM tenants WHERE id=$1")
            .bind(tenant)
            .fetch_optional(&mut *tx)
            .await?;
        if let Some(owner) = owner {
            notify_user(&mut tx, owner, Some(tenant), "subscription", "Subscription expired", "Your subscription has expired. Renew your plan to keep using paid merchant features.", "/app/subscription").await?;
        }
        n += 1;
    }
    sqlx::query("UPDATE subscription_checkouts SET status='expired' WHERE status='pending' AND expires_at < now()")
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(n)
}

pub async fn run_subscription_worker(st: AppState) {
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
        match expire_stale(&st).await {
            Ok(n) if n > 0 => tracing::info!("subscriptions: expired {n} subscriptions"),
            Ok(_) => {}
            Err(e) => tracing::warn!("subscription worker failed: {e}"),
        }
    }
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/m/subscription", get(status))
        .route("/m/subscription/checkout", post(checkout))
        .route("/m/subscription/verify", post(verify))
        .route("/webhooks/paymongo/subscription", post(webhook))
        .route("/admin/subscription/paymongo", get(creds_status).put(creds_save).delete(creds_delete))
}
