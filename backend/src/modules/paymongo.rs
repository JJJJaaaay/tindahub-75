use super::orders::mark_paid;
use crate::{audit, auth::Auth, db::{self, DbCtx, Tx}, error::*, security as sec, state::AppState};
use axum::{body::Bytes, extract::{Path, State}, http::HeaderMap, routing::{get, post}, Json, Router};
use hmac::{Hmac, Mac};
use rust_decimal::Decimal;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::Sha256;
use uuid::Uuid;

pub struct Creds { pub secret: String, pub webhook_secret: Option<String>, pub live: bool }

pub async fn load_creds(tx: &mut Tx, key: &[u8; 32]) -> AppResult<Option<Creds>> {
    let row: Option<(String, Option<String>, bool)> = sqlx::query_as("SELECT secret_key_enc, webhook_secret_enc, live_mode FROM payment_credentials").fetch_optional(&mut **tx).await?;
    match row {
        None => Ok(None),
        Some((s, w, live)) => Ok(Some(Creds { secret: sec::decrypt_secret(key, &s)?, webhook_secret: w.map(|w| sec::decrypt_secret(key, &w)).transpose()?, live })),
    }
}

fn pm_error(v: &Value) -> String {
    v["errors"][0]["detail"].as_str().map(|s| s.to_string()).unwrap_or_else(|| "PayMongo rejected the request".into())
}

pub async fn pm_call(st: &AppState, creds: &Creds, method: reqwest::Method, path: &str, body: Option<Value>) -> AppResult<Value> {
    let url = format!("{}{}", st.cfg.paymongo_base, path);
    let mut req = st.http.request(method, &url).basic_auth(&creds.secret, Some("")).header("accept", "application/json");
    if let Some(b) = body { req = req.json(&b); }
    let resp = req.send().await.map_err(|e| { tracing::warn!("paymongo request failed: {e}"); conflict("Could not reach PayMongo. Please try again shortly") })?;
    let status = resp.status();
    let v: Value = resp.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        tracing::warn!("paymongo {path} returned {status}");
        return Err(conflict(format!("PayMongo: {}", pm_error(&v))));
    }
    Ok(v)
}

pub fn centavos(d: Decimal) -> i64 { (d * Decimal::from(100)).round().to_string().parse::<i64>().unwrap_or(0) }

/// Returns (paid, payment id, amount in centavos) from a checkout session resource.
pub fn session_paid(session: &Value) -> (bool, Option<String>, Option<i64>) {
    let attrs = &session["attributes"];
    if let Some(list) = attrs["payments"].as_array() {
        for p in list {
            if p["attributes"]["status"].as_str() == Some("paid") {
                return (true, p["id"].as_str().map(|s| s.to_string()), p["attributes"]["amount"].as_i64());
            }
        }
    }
    (false, None, None)
}

pub fn verify_signature(secret: &str, header: &str, body: &[u8], live: bool, now: i64) -> bool {
    let (mut t, mut te, mut li) = ("", "", "");
    for part in header.split(',') {
        match part.trim().split_once('=') { Some(("t", v)) => t = v, Some(("te", v)) => te = v, Some(("li", v)) => li = v, _ => {} }
    }
    let provided = if live { li } else { te };
    let Ok(ts) = t.parse::<i64>() else { return false };
    if provided.is_empty() || (now - ts).abs() > 300 { return false; }
    let Ok(mut mac) = Hmac::<Sha256>::new_from_slice(secret.as_bytes()) else { return false };
    mac.update(t.as_bytes());
    mac.update(b".");
    mac.update(body);
    sec::ct_eq(&hex::encode(mac.finalize().into_bytes()), provided)
}

/// Pulls the event type, event id and checkout session out of either of PayMongo's event envelope shapes.
pub fn parse_event(v: &Value) -> (String, Option<String>, Value) {
    let d = &v["data"];
    let (etype, session) = if d["attributes"]["type"].is_string() {
        (d["attributes"]["type"].as_str().unwrap_or("").to_string(), d["attributes"]["data"].clone())
    } else {
        (d["type"].as_str().unwrap_or("").to_string(), d["data"].clone())
    };
    let id = d["id"].as_str().filter(|s| s.starts_with("evt_")).map(|s| s.to_string());
    (etype, id, session)
}

#[derive(Deserialize)]
struct CredReq { secret_key: String, webhook_secret: Option<String> }

fn owner_only(a: &Auth) -> AppResult<Uuid> {
    a.require_role(&["merchant_owner"])?;
    a.require("settings.edit")?;
    a.tenant_id()
}

async fn creds_status(State(st): State<AppState>, a: Auth) -> AppResult<Json<Value>> {
    a.require("settings.view")?;
    let slug = a.tenant.as_ref().map(|t| t.slug.clone()).unwrap_or_default();
    let mut tx = db::begin(&st.pool, &a.db_ctx()).await?;
    let c = load_creds(&mut tx, &st.cfg.mfa_key).await?;
    tx.commit().await?;
    let url = format!("{}/api/v1/webhooks/paymongo/{}", st.cfg.public_base_url, slug);
    Ok(Json(match c {
        None => json!({ "configured": false, "webhook_url": url }),
        Some(c) => json!({ "configured": true, "live_mode": c.live, "secret_key_hint": format!("{}…{}", &c.secret[..8.min(c.secret.len())], &c.secret[c.secret.len().saturating_sub(4)..]), "webhook_configured": c.webhook_secret.is_some(), "webhook_url": url }),
    }))
}

async fn creds_save(State(st): State<AppState>, a: Auth, Json(b): Json<CredReq>) -> AppResult<Json<Value>> {
    owner_only(&a)?;
    let key = b.secret_key.trim();
    let live = if key.starts_with("sk_live_") { true } else if key.starts_with("sk_test_") { false } else { return Err(invalid("The secret key must start with sk_test_ or sk_live_")) };
    if key.len() < 20 || key.len() > 200 || key.contains(char::is_whitespace) { return Err(invalid("That does not look like a PayMongo secret key")); }
    if live && !st.cfg.public_base_url.starts_with("https://") { return Err(conflict("Live keys need the platform to be served over HTTPS")); }
    let wh = b.webhook_secret.as_deref().map(str::trim).filter(|w| !w.is_empty());
    if let Some(w) = wh { if !w.starts_with("whsk_") { return Err(invalid("The webhook secret must start with whsk_")); } }
    let enc = sec::encrypt_secret(&st.cfg.mfa_key, key)?;
    let wenc = wh.map(|w| sec::encrypt_secret(&st.cfg.mfa_key, w)).transpose()?;
    let mut tx = db::begin(&st.pool, &a.db_ctx()).await?;
    sqlx::query("INSERT INTO payment_credentials (secret_key_enc, webhook_secret_enc, live_mode) VALUES ($1,$2,$3) ON CONFLICT (tenant_id) DO UPDATE SET secret_key_enc = EXCLUDED.secret_key_enc, webhook_secret_enc = EXCLUDED.webhook_secret_enc, live_mode = EXCLUDED.live_mode, updated_at = now()").bind(enc).bind(wenc).bind(live).execute(&mut *tx).await?;
    audit::log(&mut tx, &a, "payments.paymongo_configured", "payment_credentials", None, json!({ "live_mode": live, "webhook_secret_set": wh.is_some() })).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "live_mode": live })))
}

async fn creds_delete(State(st): State<AppState>, a: Auth) -> AppResult<Json<Value>> {
    owner_only(&a)?;
    let mut tx = db::begin(&st.pool, &a.db_ctx()).await?;
    sqlx::query("DELETE FROM payment_credentials").execute(&mut *tx).await?;
    audit::log(&mut tx, &a, "payments.paymongo_removed", "payment_credentials", None, json!({})).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

async fn creds_test(State(st): State<AppState>, a: Auth) -> AppResult<Json<Value>> {
    owner_only(&a)?;
    let mut tx = db::begin(&st.pool, &a.db_ctx()).await?;
    let c = load_creds(&mut tx, &st.cfg.mfa_key).await?.ok_or_else(|| conflict("Save your PayMongo keys first"))?;
    tx.commit().await?;
    pm_call(&st, &c, reqwest::Method::GET, &format!("/{}/webhooks", st.cfg.paymongo_version), None).await?;
    Ok(Json(json!({ "ok": true, "live_mode": c.live })))
}

async fn owned(st: &AppState, a: &Auth, id: Uuid) -> AppResult<(Uuid, String, String, String, String, String, Decimal)> {
    a.require_role(&["customer"])?;
    let mut tx = db::begin(&st.pool, &a.db_ctx()).await?;
    let r = sqlx::query_as("SELECT tenant_id, status, payment_status, payment_method, order_no, (SELECT name FROM store_public_info(tenant_id)), grand_total FROM customer_orders WHERE id = $1 AND user_id = $2").bind(id).bind(a.user.id).fetch_optional(&mut *tx).await?.ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(r)
}

fn svc(tenant: Uuid, user: Option<Uuid>) -> DbCtx { DbCtx { user_id: user, role: "service".into(), tenant_id: Some(tenant), supplier_id: None } }

async fn start(State(st): State<AppState>, a: Auth, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let (tenant, status, pay_status, method, order_no, store, total) = owned(&st, &a, id).await?;
    if status != "pending" || !matches!(pay_status.as_str(), "pending" | "failed") { return Err(conflict("This order is not waiting for payment")); }
    let pm = match method.as_str() { "gcash" => "gcash", "maya" => "paymaya", "card" => "card", _ => return Err(conflict("This order is not paid online")) };
    let mut tx = db::begin(&st.pool, &svc(tenant, Some(a.user.id))).await?;
    let creds = load_creds(&mut tx, &st.cfg.mfa_key).await?.ok_or_else(|| conflict("Online payments are not set up for this store"))?;
    let currency: String = sqlx::query_scalar("SELECT currency FROM tenant_settings").fetch_one(&mut *tx).await?;
    if currency != "PHP" { return Err(conflict("PayMongo supports PHP only. Change the store currency to PHP")); }
    let (pid, provider, ref_id, url, fresh): (Uuid, String, Option<String>, Option<String>, bool) = sqlx::query_as("SELECT id, provider, provider_ref, checkout_url, updated_at > now() - interval '30 minutes' FROM payments WHERE order_id = $1 AND status = 'pending' ORDER BY created_at DESC LIMIT 1 FOR UPDATE").bind(id).fetch_optional(&mut *tx).await?.ok_or_else(|| conflict("No payment is waiting for this order"))?;
    if provider != "paymongo" { return Err(conflict("This order is paid through the test payment screen")); }
    if let (Some(u), Some(_), true) = (&url, &ref_id, fresh) { tx.commit().await?; return Ok(Json(json!({ "checkout_url": u }))); }
    let (name, email): (String, String) = sqlx::query_as("SELECT full_name, email FROM users WHERE id = $1").bind(a.user.id).fetch_one(&st.pool).await?;
    let base = &st.cfg.public_base_url;
    let body = json!({ "data": { "attributes": {
        "line_items": [{ "currency": "PHP", "amount": centavos(total), "name": format!("Order {order_no}"), "quantity": 1, "description": store }],
        "payment_method_types": [pm],
        "success_url": format!("{base}/account/orders/{id}?verify=1"),
        "cancel_url": format!("{base}/account/orders/{id}"),
        "description": format!("Order {order_no} from {store}"),
        "reference_number": order_no,
        "send_email_receipt": false,
        "billing": { "name": name, "email": email },
        "metadata": { "order_id": id, "tenant_id": tenant },
    } } });
    let v = pm_call(&st, &creds, reqwest::Method::POST, &format!("/{}/checkout_sessions", st.cfg.paymongo_version), Some(body)).await?;
    let session_id = v["data"]["id"].as_str().ok_or_else(|| conflict("PayMongo returned an unexpected response"))?.to_string();
    let checkout = v["data"]["attributes"]["checkout_url"].as_str().ok_or_else(|| conflict("PayMongo returned an unexpected response"))?.to_string();
    sqlx::query("UPDATE payments SET provider_ref = $2, checkout_url = $3, updated_at = now() WHERE id = $1").bind(pid).bind(&session_id).bind(&checkout).execute(&mut *tx).await?;
    audit::log_raw(&mut tx, Some(a.user.id), Some("customer"), Some(tenant), "payment.paymongo_session_created", "payment", Some(&pid.to_string()), json!({ "order_no": order_no, "method": method }), a.ip.as_deref()).await?;
    tx.commit().await?;
    Ok(Json(json!({ "checkout_url": checkout })))
}

async fn settle(tx: &mut Tx, tenant: Uuid, pid: Uuid, expected: Decimal, paid: Option<(String, Option<i64>)>, actor: Option<Uuid>) -> AppResult<bool> {
    let Some((payment_ref, amount)) = paid else { return Ok(false) };
    if amount.map(|c| c < centavos(expected)).unwrap_or(true) {
        audit::log_raw(tx, actor, None, Some(tenant), "payment.amount_mismatch", "payment", Some(&pid.to_string()), json!({ "expected_centavos": centavos(expected), "received_centavos": amount }), None).await?;
        return Ok(false);
    }
    sqlx::query("UPDATE payments SET provider_payment_id = $2 WHERE id = $1").bind(pid).bind(&payment_ref).execute(&mut **tx).await?;
    mark_paid(tx, pid, Some(&payment_ref), actor, tenant).await?;
    Ok(true)
}

async fn verify(State(st): State<AppState>, a: Auth, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let (tenant, _, pay_status, _, _, _, total) = owned(&st, &a, id).await?;
    if pay_status == "paid" { return Ok(Json(json!({ "paid": true }))); }
    let mut tx = db::begin(&st.pool, &svc(tenant, Some(a.user.id))).await?;
    let creds = load_creds(&mut tx, &st.cfg.mfa_key).await?.ok_or_else(|| conflict("Online payments are not set up for this store"))?;
    let row: Option<(Uuid, Option<String>)> = sqlx::query_as("SELECT id, provider_ref FROM payments WHERE order_id = $1 AND provider = 'paymongo' AND status = 'pending' ORDER BY created_at DESC LIMIT 1 FOR UPDATE").bind(id).fetch_optional(&mut *tx).await?;
    let Some((pid, Some(session))) = row else { return Ok(Json(json!({ "paid": false }))) };
    let v = pm_call(&st, &creds, reqwest::Method::GET, &format!("/{}/checkout_sessions/{}", st.cfg.paymongo_version, session), None).await?;
    let (is_paid, pay_id, amount) = session_paid(&v["data"]);
    let ok = if is_paid { settle(&mut tx, tenant, pid, total, Some((pay_id.unwrap_or(session.clone()), amount)), Some(a.user.id)).await? } else { false };
    tx.commit().await?;
    Ok(Json(json!({ "paid": ok })))
}

async fn webhook(State(st): State<AppState>, Path(slug): Path<String>, headers: HeaderMap, body: Bytes) -> AppResult<Json<Value>> {
    let tenant: Uuid = sqlx::query_scalar::<_, Option<Uuid>>("SELECT tenant_by_slug($1)").bind(&slug).fetch_one(&st.pool).await?.ok_or(AppError::NotFound)?;
    let mut tx = db::begin(&st.pool, &svc(tenant, None)).await?;
    let creds = load_creds(&mut tx, &st.cfg.mfa_key).await?.ok_or(AppError::NotFound)?;
    let secret = creds.webhook_secret.clone().ok_or_else(|| bad("Webhook secret is not configured"))?;
    let sig = headers.get("paymongo-signature").and_then(|v| v.to_str().ok()).unwrap_or("");
    if !verify_signature(&secret, sig, &body, creds.live, chrono::Utc::now().timestamp()) { return Err(bad("Invalid signature")); }
    let v: Value = serde_json::from_slice(&body).map_err(|_| bad("Invalid payload"))?;
    let (etype, event_id, session) = parse_event(&v);
    if let Some(eid) = &event_id {
        let n = sqlx::query("INSERT INTO webhook_events (provider, event_id, tenant_id) VALUES ('paymongo', $1, $2) ON CONFLICT DO NOTHING").bind(eid).bind(tenant).execute(&mut *tx).await?.rows_affected();
        if n == 0 { return Ok(Json(json!({ "ok": true, "duplicate": true }))); }
    }
    if etype == "checkout_session.payment.paid" {
        if let Some(session_id) = session["id"].as_str() {
            let row: Option<(Uuid, Decimal, String)> = sqlx::query_as("SELECT p.id, p.amount, p.status FROM payments p WHERE p.provider = 'paymongo' AND p.provider_ref = $1 FOR UPDATE").bind(session_id).fetch_optional(&mut *tx).await?;
            if let Some((pid, amount, status)) = row {
                if status == "pending" {
                    let (is_paid, pay_id, paid_amount) = session_paid(&session);
                    if is_paid { settle(&mut tx, tenant, pid, amount, Some((pay_id.unwrap_or_else(|| session_id.to_string()), paid_amount)), None).await?; }
                }
            }
        }
    }
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/m/payments/paymongo", get(creds_status).put(creds_save).delete(creds_delete))
        .route("/m/payments/paymongo/test", post(creds_test))
        .route("/me/orders/{id}/pay/start", post(start))
        .route("/me/orders/{id}/pay/verify", post(verify))
        .route("/webhooks/paymongo/{slug}", post(webhook))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sign(secret: &str, t: i64, body: &str) -> String {
        let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).unwrap();
        mac.update(format!("{t}.{body}").as_bytes());
        hex::encode(mac.finalize().into_bytes())
    }

    #[test]
    fn signature_accepts_valid_and_rejects_everything_else() {
        let (secret, body, now) = ("whsk_test_secret", "{\"a\":1}", 1_700_000_000i64);
        let good = format!("t={now},te={},li=", sign(secret, now, body));
        assert!(verify_signature(secret, &good, body.as_bytes(), false, now));
        assert!(!verify_signature(secret, &good, body.as_bytes(), true, now), "test signature must not satisfy live mode");
        assert!(!verify_signature(secret, &good, b"{\"a\":2}", false, now), "tampered body");
        assert!(!verify_signature("other", &good, body.as_bytes(), false, now), "wrong secret");
        assert!(!verify_signature(secret, &good, body.as_bytes(), false, now + 301), "stale timestamp");
        assert!(!verify_signature(secret, "garbage", body.as_bytes(), false, now));
        let live = format!("t={now},te=,li={}", sign(secret, now, body));
        assert!(verify_signature(secret, &live, body.as_bytes(), true, now));
    }

    #[test]
    fn parses_both_event_envelopes_and_payment_state() {
        let a = json!({ "data": { "id": "evt_1", "type": "event", "attributes": { "type": "checkout_session.payment.paid", "data": { "id": "cs_1", "attributes": { "payments": [{ "id": "pay_1", "attributes": { "status": "paid", "amount": 12345 } }] } } } } });
        let (t, id, s) = parse_event(&a);
        assert_eq!((t.as_str(), id.as_deref(), s["id"].as_str()), ("checkout_session.payment.paid", Some("evt_1"), Some("cs_1")));
        assert_eq!(session_paid(&s), (true, Some("pay_1".into()), Some(12345)));
        let b = json!({ "data": { "id": "evt_2", "type": "checkout_session.payment.paid", "data": { "id": "cs_2", "attributes": { "payments": [{ "id": "pay_2", "attributes": { "status": "pending", "amount": 1 } }] } } } });
        let (t2, _, s2) = parse_event(&b);
        assert_eq!(t2, "checkout_session.payment.paid");
        assert!(!session_paid(&s2).0);
    }

    #[test]
    fn peso_to_centavos_is_exact() {
        assert_eq!(centavos("899.00".parse().unwrap()), 89900);
        assert_eq!(centavos("0.10".parse().unwrap()), 10);
        assert_eq!(centavos("1234.56".parse().unwrap()), 123456);
    }
}
