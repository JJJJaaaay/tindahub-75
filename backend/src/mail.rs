use crate::{audit, auth::Auth, config::SmtpConfig, db::{self, DbCtx, Tx}, error::*, state::AppState};
use axum::{extract::State, routing::{get, post}, Json, Router};
use lettre::{message::{header::ContentType, Mailbox}, transport::smtp::authentication::Credentials, AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;
use uuid::Uuid;

pub fn transport(cfg: &SmtpConfig) -> anyhow::Result<AsyncSmtpTransport<Tokio1Executor>> {
    let builder = match cfg.security.as_str() {
        "tls" => AsyncSmtpTransport::<Tokio1Executor>::relay(&cfg.host)?,
        "starttls" => AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&cfg.host)?,
        _ => AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(&cfg.host),
    };
    let mut builder = builder.port(cfg.port).timeout(Some(Duration::from_secs(15)));
    if let (Some(u), Some(p)) = (&cfg.username, &cfg.password) {
        builder = builder.credentials(Credentials::new(u.clone(), p.clone()));
    }
    Ok(builder.build())
}

/// Lets SQL-side helpers know whether email is available and what the public site address is.
pub async fn sync_settings(st: &AppState) -> anyhow::Result<()> {
    let ctx = DbCtx { user_id: None, role: "platform_admin".into(), tenant_id: None, supplier_id: None };
    let mut tx = db::begin(&st.pool, &ctx).await.map_err(|_| anyhow::anyhow!("settings sync failed"))?;
    for (k, v) in [("email_enabled", json!(st.cfg.smtp.is_some())), ("public_base_url", json!(st.cfg.public_base_url))] {
        sqlx::query("INSERT INTO platform_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()").bind(k).bind(v).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(())
}

pub async fn enqueue(tx: &mut Tx, tenant: Option<Uuid>, to: &str, subject: &str, body: &str, reply_to: Option<&str>) -> AppResult<()> {
    sqlx::query("INSERT INTO email_outbox (tenant_id, to_email, subject, body_text, reply_to) VALUES ($1,$2,$3,$4,$5)").bind(tenant).bind(to).bind(subject).bind(body).bind(reply_to).execute(&mut **tx).await?;
    Ok(())
}

pub async fn email_enabled(tx: &mut Tx) -> AppResult<bool> {
    Ok(sqlx::query_scalar("SELECT coalesce((SELECT value = 'true'::jsonb FROM platform_settings WHERE key = 'email_enabled'), false)").fetch_one(&mut **tx).await?)
}

#[derive(sqlx::FromRow)]
struct Queued { id: Uuid, to_email: String, subject: String, body_text: String, reply_to: Option<String>, attempts: i32 }

async fn send_one(mailer: &AsyncSmtpTransport<Tokio1Executor>, from: &str, q: &Queued) -> Result<(), String> {
    let from: Mailbox = from.parse().map_err(|e| format!("bad SMTP_FROM: {e}"))?;
    let to: Mailbox = q.to_email.parse().map_err(|e| format!("bad recipient: {e}"))?;
    let mut b = Message::builder().from(from).to(to).subject(q.subject.clone());
    if let Some(r) = &q.reply_to {
        if let Ok(m) = r.parse::<Mailbox>() { b = b.reply_to(m); }
    }
    let msg = b.header(ContentType::TEXT_PLAIN).body(q.body_text.clone()).map_err(|e| e.to_string())?;
    mailer.send(msg).await.map(|_| ()).map_err(|e| e.to_string())
}

pub async fn run_worker(st: AppState) {
    let Some(cfg) = st.cfg.smtp.clone() else { return };
    let mailer = match transport(&cfg) { Ok(m) => m, Err(e) => { tracing::error!("SMTP setup failed: {e}"); return; } };
    loop {
        tokio::time::sleep(Duration::from_secs(3)).await;
        let rows: Result<Vec<Queued>, _> = sqlx::query_as(
            "UPDATE email_outbox SET attempts = attempts + 1, next_attempt_at = now() + interval '10 minutes' \
             WHERE id IN (SELECT id FROM email_outbox WHERE status = 'queued' AND next_attempt_at <= now() ORDER BY created_at LIMIT 10 FOR UPDATE SKIP LOCKED) \
             RETURNING id, to_email, subject, body_text, reply_to, attempts").fetch_all(&st.pool).await;
        let Ok(rows) = rows else { continue };
        for q in rows {
            match send_one(&mailer, &cfg.from, &q).await {
                Ok(()) => { let _ = sqlx::query("UPDATE email_outbox SET status = 'sent', sent_at = now(), last_error = NULL WHERE id = $1").bind(q.id).execute(&st.pool).await; }
                Err(e) => {
                    tracing::warn!("email {} failed (attempt {}): {e}", q.id, q.attempts);
                    let _ = sqlx::query("UPDATE email_outbox SET last_error = left($2, 300), status = CASE WHEN $3 >= 6 THEN 'failed' ELSE 'queued' END, next_attempt_at = now() + make_interval(mins => $3 * 2) WHERE id = $1").bind(q.id).bind(e).bind(q.attempts).execute(&st.pool).await;
                }
            }
        }
    }
}

#[derive(Deserialize)]
struct TestReq { to: String }

async fn send_test(State(st): State<AppState>, a: Auth, Json(b): Json<TestReq>) -> AppResult<Json<Value>> {
    a.require_role(&["platform_admin"])?;
    if st.cfg.smtp.is_none() { return Err(conflict("SMTP is not configured. Set SMTP_HOST and related variables, then restart the API")); }
    if !b.to.contains('@') || b.to.len() > 254 { return Err(invalid("Enter a valid email address")); }
    let mut tx = db::begin(&st.pool, &a.db_ctx()).await?;
    enqueue(&mut tx, None, b.to.trim(), "TindaHUB test email", "This is a test email from TindaHUB. If you can read this, SMTP is working.", None).await?;
    audit::log(&mut tx, &a, "email.test_sent", "email", None, json!({ "to": b.to })).await?;
    tx.commit().await?;
    Ok(Json(json!({ "queued": true })))
}

async fn status(State(st): State<AppState>, a: Auth) -> AppResult<Json<Value>> {
    a.require_role(&["platform_admin"])?;
    let rows: Vec<Value> = sqlx::query_scalar("SELECT jsonb_build_object('to', to_email, 'subject', subject, 'status', status, 'attempts', attempts, 'error', last_error, 'created_at', created_at, 'sent_at', sent_at) FROM email_outbox ORDER BY created_at DESC LIMIT 30").fetch_all(&st.pool).await?;
    Ok(Json(json!({ "configured": st.cfg.smtp.is_some(), "host": st.cfg.smtp.as_ref().map(|s| s.host.clone()), "from": st.cfg.smtp.as_ref().map(|s| s.from.clone()), "recent": rows })))
}

pub fn routes() -> Router<AppState> {
    Router::new().route("/admin/email", get(status)).route("/admin/email/test", post(send_test))
}
