use crate::{audit, auth::ClientIp, db::{self, DbCtx}, error::*, security as sec, state::AppState};
use axum::{extract::State, routing::post, Extension, Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

#[derive(Deserialize)]
struct Forgot { email: String }

async fn forgot(State(st): State<AppState>, Extension(ClientIp(ip)): Extension<ClientIp>, Json(b): Json<Forgot>) -> AppResult<Json<Value>> {
    let enabled = st.cfg.smtp.is_some();
    let email = b.email.trim().to_lowercase();
    if enabled && email.contains('@') && email.len() <= 254 {
        let user: Option<(Uuid, String)> = sqlx::query_as("SELECT id, full_name FROM users WHERE lower(email) = $1 AND status = 'active'").bind(&email).fetch_optional(&st.pool).await?;
        if let Some((uid, name)) = user {
            let recent: i64 = sqlx::query_scalar("SELECT count(*) FROM password_resets WHERE user_id = $1 AND created_at > now() - interval '1 hour'").bind(uid).fetch_one(&st.pool).await?;
            if recent < 3 {
                let token = sec::random_token();
                let ctx = DbCtx { user_id: Some(uid), role: "anonymous".into(), tenant_id: None, supplier_id: None };
                let mut tx = db::begin(&st.pool, &ctx).await?;
                sqlx::query("INSERT INTO password_resets (user_id, token_hash, expires_at, ip) VALUES ($1,$2, now() + interval '30 minutes', $3)").bind(uid).bind(sec::sha256(&token)).bind(&ip).execute(&mut *tx).await?;
                let link = format!("{}/reset-password?token={}", st.cfg.public_base_url, token);
                let body = format!("Hi {name},\n\nSomeone asked to reset the password of your TindaHUB account. Use this link within 30 minutes:\n\n{link}\n\nIf you did not ask for this, you can ignore this email. Your password stays the same.\n");
                crate::mail::enqueue(&mut tx, None, &email, "Reset your TindaHUB password", &body, None).await?;
                audit::log_raw(&mut tx, Some(uid), None, None, "auth.password_reset_requested", "user", Some(&uid.to_string()), json!({}), ip.as_deref()).await?;
                tx.commit().await?;
            }
        }
    }
    Ok(Json(json!({ "ok": true, "email_enabled": enabled })))
}

#[derive(Deserialize)]
struct Reset { token: String, password: String }

async fn reset(State(st): State<AppState>, Extension(ClientIp(ip)): Extension<ClientIp>, Json(b): Json<Reset>) -> AppResult<Json<Value>> {
    let mut dbtx = st.pool.begin().await?;
    let row: Option<(Uuid, Uuid, String)> = sqlx::query_as("SELECT pr.id, pr.user_id, u.email FROM password_resets pr JOIN users u ON u.id = pr.user_id WHERE pr.token_hash = $1 AND pr.used_at IS NULL AND pr.expires_at > now() AND u.status = 'active' FOR UPDATE OF pr")
        .bind(sec::sha256(&b.token)).fetch_optional(&mut *dbtx).await?;
    let (_rid, uid, email) = row.ok_or_else(|| invalid("This reset link is invalid or has expired. Request a new one"))?;
    sec::validate_password(&b.password, &email)?;
    let hash = sec::hash_password(b.password).await?;
    sqlx::query("UPDATE users SET password_hash = $2, failed_logins = 0, locked_until = NULL WHERE id = $1").bind(uid).bind(hash).execute(&mut *dbtx).await?;
    sqlx::query("UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL").bind(uid).execute(&mut *dbtx).await?;
    sqlx::query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL").bind(uid).execute(&mut *dbtx).await?;
    dbtx.commit().await?;
    let ctx = DbCtx { user_id: Some(uid), role: "anonymous".into(), tenant_id: None, supplier_id: None };
    let mut tx = db::begin(&st.pool, &ctx).await?;
    audit::log_raw(&mut tx, Some(uid), None, None, "auth.password_reset_completed", "user", Some(&uid.to_string()), json!({}), ip.as_deref()).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

pub fn routes() -> Router<AppState> {
    Router::new().route("/forgot-password", post(forgot)).route("/reset-password", post(reset))
}
