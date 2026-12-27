use super::common::*;
use crate::{audit, auth::Auth, db::{self, DbCtx, Tx}, error::*, security as sec, state::AppState, util::*};
use axum::{
    extract::{DefaultBodyLimit, Multipart, Path, Query as AxQuery, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post, put},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use uuid::Uuid;

// Dropshipping platform: online-only verification (identity + DTI/SEC business registration).
// No physical-store, BIR or barangay permits are requested.
const DOC_TYPES: [&str; 4] = ["id_front","id_back","selfie_with_id","dti_sec"];
const OPTIONAL: [&str; 0] = [];
const EDITABLE: [&str; 2] = ["incomplete", "requires_resubmission"];
const MAX_IMAGE: usize = 5 * 1024 * 1024;
const MAX_PDF: usize = 8 * 1024 * 1024;
const MAX_DAYS_MORE_INFO: i64 = 7;

#[derive(Clone, Copy)]
enum Kind { Merchant, Supplier }
impl Kind { fn as_str(&self)->&'static str { match self { Kind::Merchant=>"merchant", Kind::Supplier=>"supplier" } } }

fn sniff(b: &[u8]) -> Option<(&'static str, &'static str)> {
    if b.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) { Some(("png", "image/png")) }
    else if b.starts_with(&[0xFF, 0xD8, 0xFF]) { Some(("jpg", "image/jpeg")) }
    else if b.starts_with(b"%PDF-") { Some(("pdf", "application/pdf")) }
    else { None }
}
fn safe_key(k: &str) -> bool { let Some((stem, ext)) = k.rsplit_once('.') else { return false }; k.len() <= 48 && ["jpg","png","pdf"].contains(&ext) && stem.len() == 36 && stem.chars().all(|c| c.is_ascii_hexdigit() || c == '-') }
fn path_for(st: &AppState, kind: Kind, key: &str) -> AppResult<PathBuf> { if !safe_key(key) { return Err(AppError::NotFound); } Ok(PathBuf::from(&st.cfg.verification_dir).join(kind.as_str()).join(key)) }
fn write_private(path: &std::path::Path, data: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    if let Some(dir) = path.parent() {
        #[cfg(unix)] { use std::os::unix::fs::DirBuilderExt; std::fs::DirBuilder::new().recursive(true).mode(0o700).create(dir)?; }
        #[cfg(not(unix))] std::fs::create_dir_all(dir)?;
    }
    let mut o = std::fs::OpenOptions::new(); o.write(true).create_new(true);
    #[cfg(unix)] { use std::os::unix::fs::OpenOptionsExt; o.mode(0o600); }
    let mut f = o.open(path)?; f.write_all(data)?; f.sync_all()
}
fn remove_quiet(st: &AppState, kind: Kind, key: &str) { if let Ok(p) = path_for(st, kind, key) { let _ = std::fs::remove_file(p); } }

fn clean_setup(s: &str) -> AppResult<String> {
    let v = s.trim().to_lowercase();
    if v == "online_only" || v.is_empty() { Ok("online_only".to_string()) }
    else { Err(invalid("Invalid business setup: TindaHUB uses online-only dropshipping verification; physical-store permits are not required")) }
}
fn required_for(_setup: &str) -> Vec<&'static str> {
    // Identity proves who you are; DTI/SEC proves the business is registered.
    // Dropshipping merchants and suppliers sell online, so no physical-store permit is required.
    vec!["id_front","id_back","selfie_with_id","dti_sec"]
}
fn requirements_payload(_setup: &str) -> Value {
    let req = required_for("online_only");
    let docs = DOC_TYPES.iter().map(|d| json!({
        "type": d,
        "required": true,
        "label": match *d {
            "id_front" => "Valid government ID (front)",
            "id_back" => "Valid government ID (back)",
            "selfie_with_id" => "Selfie holding the ID",
            "dti_sec" => "DTI/SEC business registration proof",
            _ => d,
        },
        "category": if ["id_front","id_back","selfie_with_id"].contains(d) { "identity" } else { "business_registration" },
        "note": ""
    })).collect::<Vec<_>>();
    json!({
        "business_setup": "online_only",
        "identity_vs_business_registration": {
            "identity": ["id_front","id_back","selfie_with_id"],
            "business_registration": ["dti_sec"],
            "note": "Identity documents prove who you are. DTI/SEC registration proves your business is legitimate. TindaHUB is an online dropshipping platform, so no physical-store, barangay or BIR permit is required."
        },
        "required_documents": req,
        "documents": docs,
        "review_sla": "Submitted applications are reviewed by the platform administrator. If more information is requested, you have 7 calendar days to submit the requested documents/details."
    })
}

fn owner_merchant(a: &Auth) -> AppResult<Uuid> { a.require_role(&["merchant_owner"])?; a.tenant_any() }
fn owner_supplier(a: &Auth) -> AppResult<Uuid> { a.require_role(&["supplier"])?; Ok(a.user.id) }
fn admin(a: &Auth) -> AppResult<DbCtx> { a.require_role(&["platform_admin"])?; Ok(a.db_ctx()) }

async fn push_history(tx: &mut Tx, kind: Kind, scope_id: Uuid, vid: Uuid, from: Option<&str>, to: &str, actor: Option<Uuid>, reason: Option<&str>) -> AppResult<()> {
    match kind {
        Kind::Merchant => { sqlx::query("INSERT INTO verification_status_history (tenant_id, verification_id, from_status, to_status, actor_user_id, reason) VALUES ($1,$2,$3,$4,$5,$6)").bind(scope_id).bind(vid).bind(from).bind(to).bind(actor).bind(reason).execute(&mut **tx).await?; }
        Kind::Supplier => { sqlx::query("INSERT INTO supplier_verification_status_history (supplier_id, verification_id, from_status, to_status, actor_user_id, reason) VALUES ($1,$2,$3,$4,$5,$6)").bind(scope_id).bind(vid).bind(from).bind(to).bind(actor).bind(reason).execute(&mut **tx).await?; }
    }
    Ok(())
}
async fn notify_admins(tx: &mut Tx, tenant: Option<Uuid>, title: &str, body: &str, link: &str) -> AppResult<()> {
    let admins: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE role = 'platform_admin' AND status = 'active'").fetch_all(&mut **tx).await?;
    for u in admins { notify_user(tx, u, tenant, "verification", title, body, link).await?; }
    Ok(())
}

async fn load_my_merchant(tx: &mut Tx, tenant: Uuid) -> AppResult<(Uuid, String, String, Value)> {
    let row: Option<(Uuid,String,String,Option<String>,Option<String>,Option<String>,Option<String>,Option<chrono::DateTime<chrono::Utc>>,Option<chrono::DateTime<chrono::Utc>>,Option<chrono::DateTime<chrono::Utc>>,Option<chrono::DateTime<chrono::Utc>>,Option<String>,Vec<String>,Option<chrono::DateTime<chrono::Utc>>,Option<chrono::DateTime<chrono::Utc>>,Option<chrono::DateTime<chrono::Utc>>)> =
        sqlx::query_as("SELECT id,status,business_setup,business_name,business_address,contact_number,business_type,privacy_ack_at,submitted_at,resubmitted_at,reviewed_at,decision_reason,flagged_docs,more_info_requested_at,more_info_deadline_at,deletion_requested_at FROM merchant_verifications WHERE tenant_id=$1").bind(tenant).fetch_optional(&mut **tx).await?;
    let (id,status,setup,business_name,business_address,contact_number,business_type,privacy_ack_at,submitted_at,resubmitted_at,reviewed_at,decision_reason,flagged_docs,more_info_requested_at,more_info_deadline_at,deletion_requested_at) = row.ok_or(AppError::NotFound)?;
    let closed_reason: Option<String> = sqlx::query_scalar("SELECT closed_reason FROM merchant_verifications WHERE id=$1").bind(id).fetch_one(&mut **tx).await?;
    let docs: Value = sqlx::query_scalar("SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'doc_type', doc_type, 'mime_type', mime_type, 'size_bytes', size_bytes, 'uploaded_at', uploaded_at) ORDER BY uploaded_at), '[]') FROM verification_documents WHERE verification_id=$1 AND status='active'").bind(id).fetch_one(&mut **tx).await?;
    let history: Value = sqlx::query_scalar("SELECT coalesce(jsonb_agg(jsonb_build_object('from', from_status, 'to', to_status, 'at', at, 'reason', reason) ORDER BY at), '[]') FROM verification_status_history WHERE verification_id=$1").bind(id).fetch_one(&mut **tx).await?;
    let present: Vec<String> = docs.as_array().map(|d| d.iter().filter_map(|x| x["doc_type"].as_str().map(|s| s.to_string())).collect()).unwrap_or_default();
    let req = required_for(&setup);
    let missing: Vec<String> = req.iter().filter(|r| !present.iter().any(|p| p==**r)).map(|s| s.to_string()).collect();
    let editable = EDITABLE.contains(&status.as_str());
    let req_payload = requirements_payload(&setup);
    let app = json!({"id":id,"status":status.clone(),"business_setup":setup.clone(),"business_name":business_name,"business_address":business_address,"contact_number":contact_number,"business_type":business_type,"privacy_ack_at":privacy_ack_at,"submitted_at":submitted_at,"resubmitted_at":resubmitted_at,"reviewed_at":reviewed_at,"decision_reason": if ["rejected","requires_resubmission","approved"].contains(&status.as_str()) { decision_reason } else { None }, "flagged_docs":flagged_docs,"more_info_requested_at":more_info_requested_at,"more_info_deadline_at":more_info_deadline_at,"deletion_requested_at":deletion_requested_at,"closed_reason":closed_reason});
    Ok((id,status,setup,json!({"application":app,"documents":docs,"history":history,"missing":missing,"editable":editable,"requirements":req_payload,"limits":{"image_mb":MAX_IMAGE/1048576,"pdf_mb":MAX_PDF/1048576,"types":["JPG","JPEG","PNG","PDF"]}})))
}
async fn load_my_supplier(tx: &mut Tx, user_id: Uuid) -> AppResult<(Uuid, String, String, Value)> {
    let row: Option<(Uuid,String,String,Option<String>,Option<String>,Option<String>,Option<String>,Option<chrono::DateTime<chrono::Utc>>,Option<chrono::DateTime<chrono::Utc>>,Option<chrono::DateTime<chrono::Utc>>,Option<chrono::DateTime<chrono::Utc>>,Option<String>,Vec<String>,Option<chrono::DateTime<chrono::Utc>>,Option<chrono::DateTime<chrono::Utc>>,Option<chrono::DateTime<chrono::Utc>>)> =
        sqlx::query_as("SELECT id,status,business_setup,business_name,business_address,contact_number,business_type,privacy_ack_at,submitted_at,resubmitted_at,reviewed_at,decision_reason,flagged_docs,more_info_requested_at,more_info_deadline_at,deletion_requested_at FROM supplier_verifications WHERE supplier_id=$1").bind(user_id).fetch_optional(&mut **tx).await?;
    let (id,status,setup,business_name,business_address,contact_number,business_type,privacy_ack_at,submitted_at,resubmitted_at,reviewed_at,decision_reason,flagged_docs,more_info_requested_at,more_info_deadline_at,deletion_requested_at) = row.ok_or(AppError::NotFound)?;
    let closed_reason: Option<String> = sqlx::query_scalar("SELECT closed_reason FROM supplier_verifications WHERE id=$1").bind(id).fetch_one(&mut **tx).await?;
    let docs: Value = sqlx::query_scalar("SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'doc_type', doc_type, 'mime_type', mime_type, 'size_bytes', size_bytes, 'uploaded_at', uploaded_at) ORDER BY uploaded_at), '[]') FROM supplier_verification_documents WHERE verification_id=$1 AND status='active'").bind(id).fetch_one(&mut **tx).await?;
    let history: Value = sqlx::query_scalar("SELECT coalesce(jsonb_agg(jsonb_build_object('from', from_status, 'to', to_status, 'at', at, 'reason', reason) ORDER BY at), '[]') FROM supplier_verification_status_history WHERE verification_id=$1").bind(id).fetch_one(&mut **tx).await?;
    let present: Vec<String> = docs.as_array().map(|d| d.iter().filter_map(|x| x["doc_type"].as_str().map(|s| s.to_string())).collect()).unwrap_or_default();
    let req = required_for(&setup);
    let missing: Vec<String> = req.iter().filter(|r| !present.iter().any(|p| p==**r)).map(|s| s.to_string()).collect();
    let editable = EDITABLE.contains(&status.as_str());
    let req_payload = requirements_payload(&setup);
    let app = json!({"id":id,"status":status.clone(),"business_setup":setup.clone(),"business_name":business_name,"business_address":business_address,"contact_number":contact_number,"business_type":business_type,"privacy_ack_at":privacy_ack_at,"submitted_at":submitted_at,"resubmitted_at":resubmitted_at,"reviewed_at":reviewed_at,"decision_reason": if ["rejected","requires_resubmission","approved"].contains(&status.as_str()) { decision_reason } else { None }, "flagged_docs":flagged_docs,"more_info_requested_at":more_info_requested_at,"more_info_deadline_at":more_info_deadline_at,"deletion_requested_at":deletion_requested_at,"closed_reason":closed_reason});
    Ok((id,status,setup,json!({"application":app,"documents":docs,"history":history,"missing":missing,"editable":editable,"requirements":req_payload,"limits":{"image_mb":MAX_IMAGE/1048576,"pdf_mb":MAX_PDF/1048576,"types":["JPG","JPEG","PNG","PDF"]}})))
}

async fn my_status_merchant(State(st): State<AppState>, a: Auth) -> AppResult<Json<Value>> { let tenant = owner_merchant(&a)?; let mut tx = db::begin(&st.pool, &a.db_ctx()).await?; let (_,_,_,v)=load_my_merchant(&mut tx, tenant).await?; tx.commit().await?; Ok(Json(v)) }
async fn my_status_supplier(State(st): State<AppState>, a: Auth) -> AppResult<Json<Value>> { let uid = owner_supplier(&a)?; let mut tx = db::begin(&st.pool, &a.db_ctx()).await?; let (_,_,_,v)=load_my_supplier(&mut tx, uid).await?; tx.commit().await?; Ok(Json(v)) }

#[derive(Deserialize)]
struct BusinessReq { business_name: String, business_address: String, contact_number: String, business_type: String, business_setup: String, store_slug: Option<String>, privacy_ack: Option<bool> }

async fn save_business_merchant(State(st): State<AppState>, a: Auth, Json(b): Json<BusinessReq>) -> AppResult<Json<Value>> {
    let tenant = owner_merchant(&a)?; let setup = clean_setup(&b.business_setup)?;
    let (name, addr, phone, btype) = (b.business_name.trim().to_string(), b.business_address.trim().to_string(), b.contact_number.trim().to_string(), b.business_type.trim().to_string());
    if name.len()<2||name.len()>120 { return Err(invalid("Enter your registered business name or store name")); }
    if addr.len()<8||addr.len()>300 { return Err(invalid("Enter your full business address")); }
    if phone.len()<7||phone.len()>30 || !phone.chars().all(|c| c.is_ascii_digit() || " +-()".contains(c)) { return Err(invalid("Enter a valid contact number")); }
    if btype.is_empty()||btype.len()>80 { return Err(invalid("Choose your business type")); }
    let mut tx = db::begin(&st.pool, &a.db_ctx()).await?;
    let (vid,status): (Uuid,String) = sqlx::query_as("SELECT id,status FROM merchant_verifications WHERE tenant_id=$1 FOR UPDATE").bind(tenant).fetch_one(&mut *tx).await?;
    if !EDITABLE.contains(&status.as_str()) { return Err(conflict("The application is locked while it is being reviewed or after approval")); }
    if let Some(slug) = b.store_slug.as_deref().map(|s| s.trim().to_lowercase()) {
        let cur: String = sqlx::query_scalar("SELECT slug FROM tenants WHERE id=$1").bind(tenant).fetch_one(&mut *tx).await?;
        if slug != cur {
            let ok = slug.len()>=3 && slug.len()<=40 && slug.chars().all(|c| c.is_ascii_lowercase()||c.is_ascii_digit()||c=='-') && !slug.starts_with('-') && !slug.ends_with('-');
            if !ok || ["admin","api","login","register","store","s","m","files","static","assets","account","app","supplier","security"].contains(&slug.as_str()) { return Err(invalid("Store link may only contain lowercase letters, numbers and dashes")); }
            sqlx::query("UPDATE tenants SET slug=$2 WHERE id=$1 AND status='pending'").bind(tenant).bind(&slug).execute(&mut *tx).await.map_err(|e| match AppError::from(e) { AppError::Conflict(_) => conflict("That store link is already taken"), o=>o })?;
        }
    }
    sqlx::query("UPDATE merchant_verifications SET business_name=$2,business_address=$3,contact_number=$4,business_type=$5,business_setup=$6,privacy_ack_at=CASE WHEN $7 THEN coalesce(privacy_ack_at, now()) ELSE privacy_ack_at END, closed_reason=NULL WHERE id=$1")
        .bind(vid).bind(&name).bind(&addr).bind(&phone).bind(&btype).bind(&setup).bind(b.privacy_ack.unwrap_or(false)).execute(&mut *tx).await?;
    audit::log(&mut tx, &a, "verification.business_info_saved", "verification", Some(&vid.to_string()), json!({"business_type":btype,"business_setup":setup})).await?;
    tx.commit().await?; Ok(Json(json!({"ok":true,"requirements":requirements_payload(&setup)})))
}

async fn save_business_supplier(State(st): State<AppState>, a: Auth, Json(b): Json<BusinessReq>) -> AppResult<Json<Value>> {
    let uid = owner_supplier(&a)?; let setup = clean_setup(&b.business_setup)?;
    let (name, addr, phone, btype) = (b.business_name.trim().to_string(), b.business_address.trim().to_string(), b.contact_number.trim().to_string(), b.business_type.trim().to_string());
    if name.len()<2||name.len()>120 { return Err(invalid("Enter your registered business name")); }
    if addr.len()<8||addr.len()>300 { return Err(invalid("Enter your full business address")); }
    if phone.len()<7||phone.len()>30 || !phone.chars().all(|c| c.is_ascii_digit() || " +-()".contains(c)) { return Err(invalid("Enter a valid contact number")); }
    if btype.is_empty()||btype.len()>80 { return Err(invalid("Choose your business type")); }
    let mut tx = db::begin(&st.pool, &a.db_ctx()).await?;
    let (vid,status): (Uuid,String) = sqlx::query_as("SELECT id,status FROM supplier_verifications WHERE supplier_id=$1 FOR UPDATE").bind(uid).fetch_one(&mut *tx).await?;
    if !EDITABLE.contains(&status.as_str()) { return Err(conflict("The application is locked while it is being reviewed or after approval")); }
    sqlx::query("UPDATE supplier_verifications SET business_name=$2,business_address=$3,contact_number=$4,business_type=$5,business_setup=$6,privacy_ack_at=CASE WHEN $7 THEN coalesce(privacy_ack_at, now()) ELSE privacy_ack_at END, closed_reason=NULL WHERE id=$1")
        .bind(vid).bind(&name).bind(&addr).bind(&phone).bind(&btype).bind(&setup).bind(b.privacy_ack.unwrap_or(false)).execute(&mut *tx).await?;
    // keep supplier profile in sync for marketplace/admin display
    sqlx::query("UPDATE supplier_profiles SET name=$2,address=$3,phone=$4 WHERE user_id=$1").bind(uid).bind(&name).bind(&addr).bind(&phone).execute(&mut *tx).await?;
    audit::log(&mut tx, &a, "supplier_verification.business_info_saved", "supplier_verification", Some(&vid.to_string()), json!({"business_type":btype,"business_setup":setup})).await?;
    tx.commit().await?; Ok(Json(json!({"ok":true,"requirements":requirements_payload(&setup)})))
}

/// Writes the new private file and updates the document rows inside `tx`. The caller must
/// delete the returned old key only after the transaction commits, and remove the new key
/// if the commit fails.
async fn save_doc(tx: &mut Tx, st: &AppState, a: &Auth, kind: Kind, scope: Uuid, vid: Uuid, status: &str, doc_type: String, bytes: Vec<u8>, mime: String, ext: &str) -> AppResult<(Uuid, Option<String>, String)> {
    if !EDITABLE.contains(&status) { return Err(conflict("Documents cannot be changed while the application is in review or after approval")); }
    let key = format!("{}.{}", Uuid::new_v4(), ext);
    let path = path_for(st, kind, &key)?;
    let b2 = bytes.clone(); let p2 = path.clone();
    tokio::task::spawn_blocking(move || write_private(&p2, &b2)).await.map_err(|e| AppError::Internal(e.into()))?.map_err(|e| AppError::Internal(e.into()))?;
    let sha = hex::encode(sec::sha256_bytes(&bytes));
    let res: AppResult<(Uuid, Option<String>)> = async {
        let old: Option<(Uuid, Option<String>)> = match kind {
            Kind::Merchant => sqlx::query_as("SELECT id, storage_key FROM verification_documents WHERE verification_id=$1 AND doc_type=$2 AND status='active' FOR UPDATE").bind(vid).bind(&doc_type).fetch_optional(&mut **tx).await?,
            Kind::Supplier => sqlx::query_as("SELECT id, storage_key FROM supplier_verification_documents WHERE verification_id=$1 AND doc_type=$2 AND status='active' FOR UPDATE").bind(vid).bind(&doc_type).fetch_optional(&mut **tx).await?,
        };
        if let Some((oid,_)) = &old {
            match kind {
                Kind::Merchant => { sqlx::query("UPDATE verification_documents SET status='replaced', replaced_at=now(), storage_key=NULL WHERE id=$1").bind(oid).execute(&mut **tx).await?; }
                Kind::Supplier => { sqlx::query("UPDATE supplier_verification_documents SET status='replaced', replaced_at=now(), storage_key=NULL WHERE id=$1").bind(oid).execute(&mut **tx).await?; }
            }
        }
        let id: Uuid = match kind {
            Kind::Merchant => sqlx::query_scalar("INSERT INTO verification_documents (verification_id, tenant_id, doc_type, storage_key, mime_type, size_bytes, sha256, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id").bind(vid).bind(scope).bind(&doc_type).bind(&key).bind(&mime).bind(bytes.len() as i32).bind(&sha).bind(a.user.id).fetch_one(&mut **tx).await?,
            Kind::Supplier => sqlx::query_scalar("INSERT INTO supplier_verification_documents (verification_id, supplier_id, doc_type, storage_key, mime_type, size_bytes, sha256, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id").bind(vid).bind(scope).bind(&doc_type).bind(&key).bind(&mime).bind(bytes.len() as i32).bind(&sha).bind(a.user.id).fetch_one(&mut **tx).await?,
        };
        match kind {
            Kind::Merchant => { sqlx::query("UPDATE merchant_verifications SET flagged_docs = array_remove(flagged_docs, $2) WHERE id=$1").bind(vid).bind(&doc_type).execute(&mut **tx).await?; }
            Kind::Supplier => { sqlx::query("UPDATE supplier_verifications SET flagged_docs = array_remove(flagged_docs, $2) WHERE id=$1").bind(vid).bind(&doc_type).execute(&mut **tx).await?; }
        }
        audit::log(&mut *tx, a, if old.is_some(){ "verification.document_replaced" } else { "verification.document_uploaded" }, if matches!(kind,Kind::Merchant){"verification_document"} else {"supplier_verification_document"}, Some(&id.to_string()), json!({"doc_type":doc_type,"mime":mime,"bytes":bytes.len(),"kind":kind.as_str()})).await?;
        Ok((id, old.and_then(|o| o.1)))
    }.await;
    match res { Ok((id, old_key)) => Ok((id, old_key, key)), Err(e) => { let _ = std::fs::remove_file(&path); Err(e) } }
}

async fn upload_common(st: &AppState, a: &Auth, kind: Kind, mut mp: Multipart) -> AppResult<(StatusCode, Json<Value>)> {
    let scope = match kind { Kind::Merchant => owner_merchant(a)?, Kind::Supplier => owner_supplier(a)? };
    let mut doc_type = String::new();
    let mut file: Option<(Option<String>, Option<String>, axum::body::Bytes)> = None;
    while let Some(field) = mp.next_field().await.map_err(|_| bad("The upload could not be read"))? {
        match field.name().unwrap_or("") {
            "doc_type" => doc_type = field.text().await.map_err(|_| bad("Invalid document type"))?,
            "file" => { let name = field.file_name().map(|s| s.to_string()); let ctype = field.content_type().map(|s| s.to_string()); let data = field.bytes().await.map_err(|_| invalid("The file is too large (maximum 8 MB)"))?; file = Some((name, ctype, data)); }
            _ => {}
        }
    }
    if !DOC_TYPES.contains(&doc_type.as_str()) { return Err(invalid("Unknown document type")); }
    let (name, ctype, data) = file.ok_or_else(|| invalid("Choose a file to upload"))?;
    if data.is_empty() { return Err(invalid("The file is empty")); }
    let (ext, mime) = sniff(&data).ok_or_else(|| invalid("Only JPG, JPEG, PNG or PDF files are accepted, and the file content must match"))?;
    let claimed = name.as_deref().and_then(|n| n.rsplit_once('.')).map(|(_,e)| e.to_lowercase()).unwrap_or_default();
    let ext_ok = match mime { "image/jpeg" => ["jpg","jpeg"].contains(&claimed.as_str()), "image/png" => claimed=="png", _ => claimed=="pdf" };
    if !ext_ok { return Err(invalid("The file extension does not match the file content")); }
    if let Some(c)=ctype.as_deref().map(|c| c.to_lowercase()) { if c!="application/octet-stream" && c!=mime && !(mime=="image/jpeg" && c=="image/jpg") { return Err(invalid("The declared file type does not match the file content")); } }
    if data.len() > if mime=="application/pdf" { MAX_PDF } else { MAX_IMAGE } { return Err(invalid(format!("That file is too large. Images may be up to {} MB and PDFs up to {} MB", MAX_IMAGE/1048576, MAX_PDF/1048576))); }

    let mut tx = db::begin(&st.pool, &a.db_ctx()).await?;
    let (vid,status): (Uuid,String) = match kind {
        Kind::Merchant => sqlx::query_as("SELECT id,status FROM merchant_verifications WHERE tenant_id=$1 FOR UPDATE").bind(scope).fetch_one(&mut *tx).await?,
        Kind::Supplier => sqlx::query_as("SELECT id,status FROM supplier_verifications WHERE supplier_id=$1 FOR UPDATE").bind(scope).fetch_one(&mut *tx).await?,
    };
    let (id, old_key, new_key) = save_doc(&mut tx, st, a, kind, scope, vid, &status, doc_type.clone(), data.to_vec(), mime.to_string(), ext).await?;
    if let Err(e) = tx.commit().await {
        remove_quiet(st, kind, &new_key);
        return Err(e.into());
    }
    if let Some(k) = old_key { remove_quiet(st, kind, &k); }
    Ok((StatusCode::CREATED, Json(json!({"id":id,"doc_type":doc_type,"mime_type":mime,"size_bytes":data.len()}))))
}
async fn upload_merchant(State(st): State<AppState>, a: Auth, mp: Multipart) -> AppResult<(StatusCode, Json<Value>)> { upload_common(&st,&a,Kind::Merchant,mp).await }
async fn upload_supplier(State(st): State<AppState>, a: Auth, mp: Multipart) -> AppResult<(StatusCode, Json<Value>)> { upload_common(&st,&a,Kind::Supplier,mp).await }

async fn remove_doc_common(st: &AppState, a: &Auth, kind: Kind, id: Uuid) -> AppResult<StatusCode> {
    let scope = match kind { Kind::Merchant => owner_merchant(a)?, Kind::Supplier => owner_supplier(a)? };
    let mut tx = db::begin(&st.pool, &a.db_ctx()).await?;
    let (dt,key,status): (String, Option<String>, String) = match kind {
        Kind::Merchant => sqlx::query_as("SELECT d.doc_type,d.storage_key,v.status FROM verification_documents d JOIN merchant_verifications v ON v.id=d.verification_id WHERE d.id=$1 AND d.tenant_id=$2 AND d.status='active' FOR UPDATE OF d").bind(id).bind(scope).fetch_optional(&mut *tx).await?.ok_or(AppError::NotFound)?,
        Kind::Supplier => sqlx::query_as("SELECT d.doc_type,d.storage_key,v.status FROM supplier_verification_documents d JOIN supplier_verifications v ON v.id=d.verification_id WHERE d.id=$1 AND d.supplier_id=$2 AND d.status='active' FOR UPDATE OF d").bind(id).bind(scope).fetch_optional(&mut *tx).await?.ok_or(AppError::NotFound)?,
    };
    if !OPTIONAL.contains(&dt.as_str()) { return Err(conflict("Required documents can be replaced but not removed")); }
    if !EDITABLE.contains(&status.as_str()) { return Err(conflict("Documents cannot be changed while the application is in review or after approval")); }
    match kind {
        Kind::Merchant => sqlx::query("UPDATE verification_documents SET status='deleted', deleted_at=now(), storage_key=NULL WHERE id=$1").bind(id).execute(&mut *tx).await?,
        Kind::Supplier => sqlx::query("UPDATE supplier_verification_documents SET status='deleted', deleted_at=now(), storage_key=NULL WHERE id=$1").bind(id).execute(&mut *tx).await?,
    };
    audit::log(&mut tx, a, "verification.document_removed", if matches!(kind,Kind::Merchant){"verification_document"} else {"supplier_verification_document"}, Some(&id.to_string()), json!({"doc_type":dt,"kind":kind.as_str()})).await?;
    tx.commit().await?; if let Some(k)=key { remove_quiet(st, kind, &k); } Ok(StatusCode::NO_CONTENT)
}
async fn remove_optional_merchant(State(st): State<AppState>, a: Auth, Path(id): Path<Uuid>) -> AppResult<StatusCode> { remove_doc_common(&st,&a,Kind::Merchant,id).await }
async fn remove_optional_supplier(State(st): State<AppState>, a: Auth, Path(id): Path<Uuid>) -> AppResult<StatusCode> { remove_doc_common(&st,&a,Kind::Supplier,id).await }

async fn submit_common(st: &AppState, a: &Auth, kind: Kind) -> AppResult<Json<Value>> {
    let scope = match kind { Kind::Merchant => owner_merchant(a)?, Kind::Supplier => owner_supplier(a)? };
    let mut tx = db::begin(&st.pool, &a.db_ctx()).await?;
    let (vid,status,name,addr,phone,btype,setup,ack,flagged): (Uuid,String,Option<String>,Option<String>,Option<String>,Option<String>,String,Option<chrono::DateTime<chrono::Utc>>,Vec<String>) = match kind {
        Kind::Merchant => sqlx::query_as("SELECT id,status,business_name,business_address,contact_number,business_type,business_setup,privacy_ack_at,flagged_docs FROM merchant_verifications WHERE tenant_id=$1 FOR UPDATE").bind(scope).fetch_one(&mut *tx).await?,
        Kind::Supplier => sqlx::query_as("SELECT id,status,business_name,business_address,contact_number,business_type,business_setup,privacy_ack_at,flagged_docs FROM supplier_verifications WHERE supplier_id=$1 FOR UPDATE").bind(scope).fetch_one(&mut *tx).await?,
    };
    if !EDITABLE.contains(&status.as_str()) { return Err(conflict("This application is already submitted or approved")); }
    if [&name,&addr,&phone,&btype].iter().any(|v| v.as_deref().map(|s| s.trim().is_empty()).unwrap_or(true)) { return Err(invalid("Complete your business information first")); }
    if ack.is_none() { return Err(invalid("Please read and accept the privacy notice")); }
    let present: Vec<String> = match kind {
        Kind::Merchant => sqlx::query_scalar("SELECT doc_type FROM verification_documents WHERE verification_id=$1 AND status='active'").bind(vid).fetch_all(&mut *tx).await?,
        Kind::Supplier => sqlx::query_scalar("SELECT doc_type FROM supplier_verification_documents WHERE verification_id=$1 AND status='active'").bind(vid).fetch_all(&mut *tx).await?,
    };
    let req = required_for(&setup);
    let missing: Vec<String> = req.iter().filter(|r| !present.iter().any(|p| p==**r)).map(|s| s.to_string()).collect();
    if !missing.is_empty() { return Err(invalid(format!("Upload the missing required documents: {}", missing.join(", ")))); }
    if !flagged.is_empty() { return Err(conflict(format!("Replace the documents the reviewer flagged first: {}", flagged.join(", ")))); }
    match kind {
        Kind::Merchant => { sqlx::query("UPDATE merchant_verifications SET status='pending_review', submitted_at=coalesce(submitted_at, now()), resubmitted_at=CASE WHEN submitted_at IS NOT NULL THEN now() ELSE resubmitted_at END, more_info_requested_at=NULL, more_info_deadline_at=NULL, closed_reason=NULL WHERE id=$1").bind(vid).execute(&mut *tx).await?; }
        Kind::Supplier => { sqlx::query("UPDATE supplier_verifications SET status='pending_review', submitted_at=coalesce(submitted_at, now()), resubmitted_at=CASE WHEN submitted_at IS NOT NULL THEN now() ELSE resubmitted_at END, more_info_requested_at=NULL, more_info_deadline_at=NULL, closed_reason=NULL WHERE id=$1").bind(vid).execute(&mut *tx).await?; sqlx::query("UPDATE supplier_profiles SET status='pending' WHERE user_id=$1 AND status <> 'suspended'").bind(scope).execute(&mut *tx).await?; }
    }
    push_history(&mut tx, kind, scope, vid, Some(&status), "pending_review", Some(a.user.id), None).await?;
    notify_admins(&mut tx, if matches!(kind,Kind::Merchant){Some(scope)} else {None}, &format!("{} verification submitted", if matches!(kind,Kind::Merchant){"Merchant"} else {"Supplier"}), name.as_deref().unwrap_or("An account"), if matches!(kind,Kind::Merchant){"/admin/verifications/merchants"} else {"/admin/verifications/suppliers"}).await?;
    audit::log(&mut tx, a, if status=="incomplete" { "verification.submitted" } else { "verification.resubmitted" }, if matches!(kind,Kind::Merchant){"verification"} else {"supplier_verification"}, Some(&vid.to_string()), json!({"from":status,"kind":kind.as_str()})).await?;
    tx.commit().await?; Ok(Json(json!({"status":"pending_review"})))
}
async fn submit_merchant(State(st): State<AppState>, a: Auth) -> AppResult<Json<Value>> { submit_common(&st,&a,Kind::Merchant).await }
async fn submit_supplier(State(st): State<AppState>, a: Auth) -> AppResult<Json<Value>> { submit_common(&st,&a,Kind::Supplier).await }

#[derive(Deserialize)]
struct DeletionReq { reason: Option<String> }
async fn deletion_common(st: &AppState, a: &Auth, kind: Kind, b: DeletionReq) -> AppResult<Json<Value>> {
    let scope = match kind { Kind::Merchant => owner_merchant(a)?, Kind::Supplier => owner_supplier(a)? };
    let mut tx = db::begin(&st.pool, &a.db_ctx()).await?;
    let (vid, status): (Uuid, String) = match kind {
        Kind::Merchant => sqlx::query_as("SELECT id, status FROM merchant_verifications WHERE tenant_id=$1 FOR UPDATE").bind(scope).fetch_one(&mut *tx).await?,
        Kind::Supplier => sqlx::query_as("SELECT id, status FROM supplier_verifications WHERE supplier_id=$1 FOR UPDATE").bind(scope).fetch_one(&mut *tx).await?,
    };
    // Requests are only actionable for applications that are not approved and not in review;
    // accepting a request that an administrator can never process would mislead the user.
    if !["incomplete", "rejected", "requires_resubmission"].contains(&status.as_str()) {
        return Err(conflict("Documents of approved, submitted or under-review applications must be retained and cannot be deleted on request"));
    }
    match kind {
        Kind::Merchant => { sqlx::query("UPDATE merchant_verifications SET deletion_requested_at=now(), deletion_reason=$2 WHERE id=$1").bind(vid).bind(b.reason.as_deref().map(|r| r.chars().take(500).collect::<String>())).execute(&mut *tx).await?; }
        Kind::Supplier => { sqlx::query("UPDATE supplier_verifications SET deletion_requested_at=now(), deletion_reason=$2 WHERE id=$1").bind(vid).bind(b.reason.as_deref().map(|r| r.chars().take(500).collect::<String>())).execute(&mut *tx).await?; }
    };
    notify_admins(&mut tx, if matches!(kind,Kind::Merchant){Some(scope)} else {None}, "Verification document deletion requested", "A user asked for their verification documents to be deleted", if matches!(kind,Kind::Merchant){"/admin/verifications/merchants"} else {"/admin/verifications/suppliers"}).await?;
    audit::log(&mut tx, a, "verification.deletion_requested", if matches!(kind,Kind::Merchant){"verification"} else {"supplier_verification"}, Some(&vid.to_string()), json!({"kind":kind.as_str()})).await?;
    tx.commit().await?; Ok(Json(json!({"ok":true,"note":"Documents of rejected, expired, or unfinished applications may be deleted on request. Approved records may be retained as required by law/platform rules."})))
}
async fn request_deletion_merchant(State(st): State<AppState>, a: Auth, Json(b): Json<DeletionReq>) -> AppResult<Json<Value>> { deletion_common(&st,&a,Kind::Merchant,b).await }
async fn request_deletion_supplier(State(st): State<AppState>, a: Auth, Json(b): Json<DeletionReq>) -> AppResult<Json<Value>> { deletion_common(&st,&a,Kind::Supplier,b).await }

fn file_response(mime: &str, doc_type: &str, data: Vec<u8>) -> Response {
    let ext = match mime { "image/png" => "png", "application/pdf" => "pdf", _ => "jpg" };
    ([(header::CONTENT_TYPE, mime.to_string()), (header::CONTENT_DISPOSITION, format!("inline; filename=\"{doc_type}.{ext}\"")), (header::CACHE_CONTROL, "no-store, private".to_string()), (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_string())], data).into_response()
}
async fn stream_doc(st: &AppState, a: &Auth, ctx: DbCtx, kind: Kind, id: Uuid, expected_vid: Option<Uuid>) -> AppResult<Response> {
    let mut tx = db::begin(&st.pool, &ctx).await?;
    let (key,mime,doc_type,vid): (Option<String>,String,String,Uuid) = match kind {
        Kind::Merchant => sqlx::query_as("SELECT storage_key,mime_type,doc_type,verification_id FROM verification_documents WHERE id=$1 AND status='active'").bind(id).fetch_optional(&mut *tx).await?.ok_or(AppError::NotFound)?,
        Kind::Supplier => sqlx::query_as("SELECT storage_key,mime_type,doc_type,verification_id FROM supplier_verification_documents WHERE id=$1 AND status='active'").bind(id).fetch_optional(&mut *tx).await?.ok_or(AppError::NotFound)?,
    };
    if expected_vid.map(|v| v!=vid).unwrap_or(false) { return Err(AppError::NotFound); }
    let key = key.ok_or(AppError::NotFound)?;
    let path = path_for(st, kind, &key)?;
    let data = tokio::fs::read(&path).await.map_err(|_| AppError::NotFound)?;
    audit::log(&mut tx, a, "verification.document_viewed", if matches!(kind,Kind::Merchant){"verification_document"} else {"supplier_verification_document"}, Some(&id.to_string()), json!({"doc_type":doc_type,"kind":kind.as_str()})).await?;
    tx.commit().await?; Ok(file_response(&mime,&doc_type,data))
}
async fn my_document_merchant(State(st): State<AppState>, a: Auth, Path(id): Path<Uuid>) -> AppResult<Response> { owner_merchant(&a)?; stream_doc(&st,&a,a.db_ctx(),Kind::Merchant,id,None).await }
async fn my_document_supplier(State(st): State<AppState>, a: Auth, Path(id): Path<Uuid>) -> AppResult<Response> { owner_supplier(&a)?; stream_doc(&st,&a,a.db_ctx(),Kind::Supplier,id,None).await }

#[derive(Deserialize)] struct ListQ { page: Option<i64>, per_page: Option<i64>, status: Option<String>, q: Option<String> }
fn page(per: Option<i64>, page: Option<i64>) -> (i64,i64,i64) { let per = per.unwrap_or(20).clamp(1,100); let page = page.unwrap_or(1).clamp(1,1_000_000); (per,page,(page-1)*per) }

async fn admin_list_merchant(State(st): State<AppState>, a: Auth, AxQuery(q): AxQuery<ListQ>) -> AppResult<Json<Value>> {
    let ctx = admin(&a)?; let (per,page,off)=page(per_from(&q.per_page), q.page); let status=q.status.clone().filter(|s| !s.is_empty()); let term=q.q.as_deref().filter(|s| !s.is_empty()).map(|s| format!("%{}%", esc_like(s)));
    let mut tx = db::begin(&st.pool, &ctx).await?;
    let total: i64 = sqlx::query_scalar("SELECT count(*) FROM merchant_verifications v JOIN tenants t ON t.id=v.tenant_id JOIN users u ON u.id=t.owner_user_id WHERE ($1::text IS NULL OR v.status=$1) AND ($2::text IS NULL OR t.name ILIKE $2 OR u.email ILIKE $2 OR v.business_name ILIKE $2 OR t.slug ILIKE $2)").bind(&status).bind(&term).fetch_one(&mut *tx).await?;
    let rows: Vec<Value> = sqlx::query_scalar("SELECT jsonb_build_object('id',v.id,'kind','merchant','tenant_id',v.tenant_id,'status',v.status,'business_name',coalesce(v.business_name,t.name),'business_setup',v.business_setup,'store_name',t.name,'slug',t.slug,'owner_name',u.full_name,'owner_email',u.email,'submitted_at',v.submitted_at,'reviewed_at',v.reviewed_at,'more_info_deadline_at',v.more_info_deadline_at,'deletion_requested_at',v.deletion_requested_at,'doc_count',(SELECT count(*) FROM verification_documents d WHERE d.verification_id=v.id AND d.status='active')) FROM merchant_verifications v JOIN tenants t ON t.id=v.tenant_id JOIN users u ON u.id=t.owner_user_id WHERE ($1::text IS NULL OR v.status=$1) AND ($2::text IS NULL OR t.name ILIKE $2 OR u.email ILIKE $2 OR v.business_name ILIKE $2 OR t.slug ILIKE $2) ORDER BY CASE v.status WHEN 'pending_review' THEN 0 WHEN 'under_review' THEN 1 WHEN 'requires_resubmission' THEN 2 ELSE 3 END, coalesce(v.submitted_at,v.created_at) DESC LIMIT $3 OFFSET $4").bind(&status).bind(&term).bind(per).bind(off).fetch_all(&mut *tx).await?;
    tx.commit().await?; Ok(Json(json!({"data":rows,"total":total,"page":page,"per_page":per})))
}
fn per_from(p: &Option<i64>) -> Option<i64> { *p }

async fn admin_list_supplier(State(st): State<AppState>, a: Auth, AxQuery(q): AxQuery<ListQ>) -> AppResult<Json<Value>> {
    let ctx = admin(&a)?; let (per,page,off)=page(per_from(&q.per_page), q.page); let status=q.status.clone().filter(|s| !s.is_empty()); let term=q.q.as_deref().filter(|s| !s.is_empty()).map(|s| format!("%{}%", esc_like(s)));
    let mut tx = db::begin(&st.pool, &ctx).await?;
    let total: i64 = sqlx::query_scalar("SELECT count(*) FROM supplier_verifications v JOIN users u ON u.id=v.supplier_id WHERE ($1::text IS NULL OR v.status=$1) AND ($2::text IS NULL OR u.email ILIKE $2 OR u.full_name ILIKE $2 OR v.business_name ILIKE $2)").bind(&status).bind(&term).fetch_one(&mut *tx).await?;
    let rows: Vec<Value> = sqlx::query_scalar("SELECT jsonb_build_object('id',v.id,'kind','supplier','supplier_id',v.supplier_id,'status',v.status,'business_name',coalesce(v.business_name,u.full_name),'business_setup',v.business_setup,'owner_name',u.full_name,'owner_email',u.email,'submitted_at',v.submitted_at,'reviewed_at',v.reviewed_at,'more_info_deadline_at',v.more_info_deadline_at,'deletion_requested_at',v.deletion_requested_at,'doc_count',(SELECT count(*) FROM supplier_verification_documents d WHERE d.verification_id=v.id AND d.status='active')) FROM supplier_verifications v JOIN users u ON u.id=v.supplier_id WHERE ($1::text IS NULL OR v.status=$1) AND ($2::text IS NULL OR u.email ILIKE $2 OR u.full_name ILIKE $2 OR v.business_name ILIKE $2) ORDER BY CASE v.status WHEN 'pending_review' THEN 0 WHEN 'under_review' THEN 1 WHEN 'requires_resubmission' THEN 2 ELSE 3 END, coalesce(v.submitted_at,v.created_at) DESC LIMIT $3 OFFSET $4").bind(&status).bind(&term).bind(per).bind(off).fetch_all(&mut *tx).await?;
    tx.commit().await?; Ok(Json(json!({"data":rows,"total":total,"page":page,"per_page":per})))
}

async fn admin_detail_merchant(State(st): State<AppState>, a: Auth, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let ctx = admin(&a)?; let mut tx = db::begin(&st.pool, &ctx).await?;
    let v: Option<Value> = sqlx::query_scalar("SELECT jsonb_build_object('kind','merchant','id',v.id,'tenant_id',v.tenant_id,'status',v.status,'business_setup',v.business_setup,'business_name',v.business_name,'business_address',v.business_address,'contact_number',v.contact_number,'business_type',v.business_type,'submitted_at',v.submitted_at,'resubmitted_at',v.resubmitted_at,'reviewed_at',v.reviewed_at,'decision_reason',v.decision_reason,'flagged_docs',v.flagged_docs,'more_info_requested_at',v.more_info_requested_at,'more_info_deadline_at',v.more_info_deadline_at,'deletion_requested_at',v.deletion_requested_at,'closed_reason',v.closed_reason,'store_name',t.name,'slug',t.slug,'owner_name',u.full_name,'owner_email',u.email,'tenant_status',t.status,'requirements',NULL) FROM merchant_verifications v JOIN tenants t ON t.id=v.tenant_id JOIN users u ON u.id=t.owner_user_id WHERE v.id=$1").bind(id).fetch_optional(&mut *tx).await?;
    let mut v = v.ok_or(AppError::NotFound)?;
    let docs: Value = sqlx::query_scalar("SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'doc_type', doc_type, 'mime_type', mime_type, 'size_bytes', size_bytes, 'uploaded_at', uploaded_at) ORDER BY uploaded_at), '[]') FROM verification_documents WHERE verification_id=$1 AND status='active'").bind(id).fetch_one(&mut *tx).await?;
    let history: Value = sqlx::query_scalar("SELECT coalesce(jsonb_agg(jsonb_build_object('from', from_status, 'to', to_status, 'at', at, 'reason', reason) ORDER BY at), '[]') FROM verification_status_history WHERE verification_id=$1").bind(id).fetch_one(&mut *tx).await?;
    let setup = v["business_setup"].as_str().unwrap_or("online_only").to_string();
    v["documents"] = docs; v["history"]=history; v["requirements"]=requirements_payload(&setup);
    let present: Vec<String> = v["documents"].as_array().map(|d| d.iter().filter_map(|x| x["doc_type"].as_str().map(|s| s.to_string())).collect()).unwrap_or_default();
    let req = required_for(&setup); let missing: Vec<String> = req.iter().filter(|r| !present.iter().any(|p| p==**r)).map(|s| s.to_string()).collect(); v["missing"]=json!(missing);
    tx.commit().await?; Ok(Json(v))
}
async fn admin_detail_supplier(State(st): State<AppState>, a: Auth, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let ctx = admin(&a)?; let mut tx = db::begin(&st.pool, &ctx).await?;
    let v: Option<Value> = sqlx::query_scalar("SELECT jsonb_build_object('kind','supplier','id',v.id,'supplier_id',v.supplier_id,'status',v.status,'business_setup',v.business_setup,'business_name',v.business_name,'business_address',v.business_address,'contact_number',v.contact_number,'business_type',v.business_type,'submitted_at',v.submitted_at,'resubmitted_at',v.resubmitted_at,'reviewed_at',v.reviewed_at,'decision_reason',v.decision_reason,'flagged_docs',v.flagged_docs,'more_info_requested_at',v.more_info_requested_at,'more_info_deadline_at',v.more_info_deadline_at,'deletion_requested_at',v.deletion_requested_at,'closed_reason',v.closed_reason,'owner_name',u.full_name,'owner_email',u.email,'account_status',u.status,'requirements',NULL) FROM supplier_verifications v JOIN users u ON u.id=v.supplier_id WHERE v.id=$1").bind(id).fetch_optional(&mut *tx).await?;
    let mut v = v.ok_or(AppError::NotFound)?;
    let docs: Value = sqlx::query_scalar("SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'doc_type', doc_type, 'mime_type', mime_type, 'size_bytes', size_bytes, 'uploaded_at', uploaded_at) ORDER BY uploaded_at), '[]') FROM supplier_verification_documents WHERE verification_id=$1 AND status='active'").bind(id).fetch_one(&mut *tx).await?;
    let history: Value = sqlx::query_scalar("SELECT coalesce(jsonb_agg(jsonb_build_object('from', from_status, 'to', to_status, 'at', at, 'reason', reason) ORDER BY at), '[]') FROM supplier_verification_status_history WHERE verification_id=$1").bind(id).fetch_one(&mut *tx).await?;
    let setup = v["business_setup"].as_str().unwrap_or("online_only").to_string();
    v["documents"] = docs; v["history"]=history; v["requirements"]=requirements_payload(&setup);
    let present: Vec<String> = v["documents"].as_array().map(|d| d.iter().filter_map(|x| x["doc_type"].as_str().map(|s| s.to_string())).collect()).unwrap_or_default();
    let req = required_for(&setup); let missing: Vec<String> = req.iter().filter(|r| !present.iter().any(|p| p==**r)).map(|s| s.to_string()).collect(); v["missing"]=json!(missing);
    tx.commit().await?; Ok(Json(v))
}

async fn admin_document_merchant(State(st): State<AppState>, a: Auth, Path((vid, did)): Path<(Uuid,Uuid)>) -> AppResult<Response> { let ctx = admin(&a)?; stream_doc(&st,&a,ctx,Kind::Merchant,did,Some(vid)).await }
async fn admin_document_supplier(State(st): State<AppState>, a: Auth, Path((vid, did)): Path<(Uuid,Uuid)>) -> AppResult<Response> { let ctx = admin(&a)?; stream_doc(&st,&a,ctx,Kind::Supplier,did,Some(vid)).await }

#[derive(Deserialize)] struct DecisionReq { reason: Option<String>, flagged_docs: Option<Vec<String>> }

async fn load_for_admin(tx: &mut Tx, kind: Kind, id: Uuid) -> AppResult<(Uuid,String,String,Uuid,Option<String>)> {
    match kind {
        Kind::Merchant => {
            let row:(Uuid,String,Option<String>,Uuid,Uuid) = sqlx::query_as("SELECT v.tenant_id,v.status,v.business_name,t.owner_user_id,v.id FROM merchant_verifications v JOIN tenants t ON t.id=v.tenant_id WHERE v.id=$1 FOR UPDATE").bind(id).fetch_optional(&mut **tx).await?.ok_or(AppError::NotFound)?;
            Ok((row.0,row.1,row.2.unwrap_or_default(),row.3,Some(row.4.to_string())))
        }
        Kind::Supplier => {
            let row:(Uuid,String,Option<String>,Uuid) = sqlx::query_as("SELECT v.supplier_id,v.status,v.business_name,v.id FROM supplier_verifications v WHERE v.id=$1 FOR UPDATE").bind(id).fetch_optional(&mut **tx).await?.ok_or(AppError::NotFound)?;
            Ok((row.0,row.1,row.2.unwrap_or_default(),row.0,None))
        }
    }
}
async fn record_review(tx:&mut Tx, a:&Auth, kind:Kind, scope:Uuid, vid:Uuid, decision:&str, reason:Option<&str>, flagged:&[String]) -> AppResult<()> {
    let checklist: Value = match kind { Kind::Merchant => sqlx::query_scalar("SELECT checklist FROM merchant_verifications WHERE id=$1").bind(vid).fetch_one(&mut **tx).await?, Kind::Supplier => sqlx::query_scalar("SELECT checklist FROM supplier_verifications WHERE id=$1").bind(vid).fetch_one(&mut **tx).await? };
    match kind {
        Kind::Merchant => { sqlx::query("INSERT INTO verification_reviews (tenant_id, verification_id, admin_user_id, decision, reason, checklist, flagged_docs) VALUES ($1,$2,$3,$4,$5,$6,$7)").bind(scope).bind(vid).bind(a.user.id).bind(decision).bind(reason).bind(checklist).bind(flagged).execute(&mut **tx).await?; }
        Kind::Supplier => { sqlx::query("INSERT INTO supplier_verification_reviews (supplier_id, verification_id, admin_user_id, decision, reason, checklist, flagged_docs) VALUES ($1,$2,$3,$4,$5,$6,$7)").bind(scope).bind(vid).bind(a.user.id).bind(decision).bind(reason).bind(checklist).bind(flagged).execute(&mut **tx).await?; }
    } Ok(())
}

async fn start_review_common(st:&AppState,a:&Auth,kind:Kind,id:Uuid)->AppResult<Json<Value>>{
    let ctx=admin(a)?; let mut tx=db::begin(&st.pool,&ctx).await?;
    let (scope,status,_name,owner,_)=load_for_admin(&mut tx,kind,id).await?;
    if status=="under_review" { tx.commit().await?; return Ok(Json(json!({"status":"under_review"}))); }
    if status!="pending_review" { return Err(conflict("Only submitted applications can be moved to under review")); }
    match kind {
        Kind::Merchant => sqlx::query("UPDATE merchant_verifications SET status='under_review', review_started_at=now(), reviewed_by=$2 WHERE id=$1").bind(id).bind(a.user.id).execute(&mut *tx).await?,
        Kind::Supplier => sqlx::query("UPDATE supplier_verifications SET status='under_review', review_started_at=now(), reviewed_by=$2 WHERE id=$1").bind(id).bind(a.user.id).execute(&mut *tx).await?,
    };
    push_history(&mut tx,kind,scope,id,Some(&status),"under_review",Some(a.user.id),None).await?;
    record_review(&mut tx,a,kind,scope,id,"start_review",None,&[]).await?;
    notify_user(&mut tx, owner, if matches!(kind,Kind::Merchant){Some(scope)} else {None}, "verification", "Your application is under review", "A platform administrator is reviewing your submitted documents.", if matches!(kind,Kind::Merchant){"/app/verification"} else {"/supplier/verification"}).await?;
    audit::log_raw(&mut tx, Some(a.user.id), Some("platform_admin"), if matches!(kind,Kind::Merchant){Some(scope)} else {None}, "verification.review_started", if matches!(kind,Kind::Merchant){"verification"} else {"supplier_verification"}, Some(&id.to_string()), json!({"kind":kind.as_str()}), a.ip.as_deref()).await?;
    tx.commit().await?; Ok(Json(json!({"status":"under_review"})))
}

async fn approve_common(st:&AppState,a:&Auth,kind:Kind,id:Uuid)->AppResult<Json<Value>>{
    let ctx=admin(a)?; let mut tx=db::begin(&st.pool,&ctx).await?;
    let (scope,status,name,owner,_)=load_for_admin(&mut tx,kind,id).await?;
    if status!="under_review" { return Err(conflict("Open the application and start review before approving")); }
    let (setup,present): (String,Vec<String>) = match kind {
        Kind::Merchant => { let setup:String = sqlx::query_scalar("SELECT business_setup FROM merchant_verifications WHERE id=$1").bind(id).fetch_one(&mut *tx).await?; let docs:Vec<String>=sqlx::query_scalar("SELECT doc_type FROM verification_documents WHERE verification_id=$1 AND status='active'").bind(id).fetch_all(&mut *tx).await?; (setup,docs) }
        Kind::Supplier => { let setup:String = sqlx::query_scalar("SELECT business_setup FROM supplier_verifications WHERE id=$1").bind(id).fetch_one(&mut *tx).await?; let docs:Vec<String>=sqlx::query_scalar("SELECT doc_type FROM supplier_verification_documents WHERE verification_id=$1 AND status='active'").bind(id).fetch_all(&mut *tx).await?; (setup,docs) }
    };
    let req = required_for(&setup);
    let missing: Vec<String> = req.iter().filter(|r| !present.iter().any(|p| p==**r)).map(|s| s.to_string()).collect();
    if !missing.is_empty() { return Err(conflict(format!("Missing required documents: {}", missing.join(", ")))); }
    match kind {
        Kind::Merchant => {
            // Approval may activate a pending business, but must never silently lift an
            // administrative suspension/deactivation/rejection.
            let tenant_status: String = sqlx::query_scalar("SELECT status FROM tenants WHERE id=$1 FOR UPDATE").bind(scope).fetch_one(&mut *tx).await?;
            if !["pending", "active"].contains(&tenant_status.as_str()) {
                return Err(conflict(format!("This business is currently {tenant_status}. Reactivate it before approving verification.")));
            }
            sqlx::query("UPDATE merchant_verifications SET status='approved', reviewed_at=now(), reviewed_by=$2, decision_reason=NULL, flagged_docs='{}', more_info_requested_at=NULL, more_info_deadline_at=NULL, closed_reason=NULL WHERE id=$1").bind(id).bind(a.user.id).execute(&mut *tx).await?;
            sqlx::query("UPDATE tenants SET status='active', approved_at=coalesce(approved_at, now()), approved_by=$2, status_reason=NULL WHERE id=$1").bind(scope).bind(a.user.id).execute(&mut *tx).await?;
        }
        Kind::Supplier => {
            let (user_status, profile_status): (String, Option<String>) = sqlx::query_as("SELECT u.status, sp.status FROM users u LEFT JOIN supplier_profiles sp ON sp.user_id=u.id WHERE u.id=$1").bind(scope).fetch_optional(&mut *tx).await?.ok_or(AppError::NotFound)?;
            if user_status != "active" {
                return Err(conflict("This supplier account is disabled. Enable it before approving verification."));
            }
            if profile_status.as_deref() == Some("suspended") {
                return Err(conflict("This supplier is suspended. Reactivate it before approving verification."));
            }
            sqlx::query("UPDATE supplier_verifications SET status='approved', reviewed_at=now(), reviewed_by=$2, decision_reason=NULL, flagged_docs='{}', more_info_requested_at=NULL, more_info_deadline_at=NULL, closed_reason=NULL WHERE id=$1").bind(id).bind(a.user.id).execute(&mut *tx).await?;
            // users.status is left untouched so a disabled account stays disabled.
            sqlx::query("UPDATE supplier_profiles SET status='active' WHERE user_id=$1 AND status <> 'suspended'").bind(scope).execute(&mut *tx).await?;
        }
    }
    push_history(&mut tx,kind,scope,id,Some("under_review"),"approved",Some(a.user.id),None).await?;
    record_review(&mut tx,a,kind,scope,id,"approve",None,&[]).await?;
    notify_user(&mut tx, owner, if matches!(kind,Kind::Merchant){Some(scope)} else {None}, "verification", "Your verification was approved", &format!("{} has been approved.", if name.is_empty(){"Your account"} else {&name}), if matches!(kind,Kind::Merchant){"/app"} else {"/supplier"}).await?;
    audit::log_raw(&mut tx, Some(a.user.id), Some("platform_admin"), if matches!(kind,Kind::Merchant){Some(scope)} else {None}, "verification.approved", if matches!(kind,Kind::Merchant){"verification"} else {"supplier_verification"}, Some(&id.to_string()), json!({"kind":kind.as_str()}), a.ip.as_deref()).await?;
    tx.commit().await?; Ok(Json(json!({"status":"approved"})))
}

async fn request_more_common(st:&AppState,a:&Auth,kind:Kind,id:Uuid,body:DecisionReq)->AppResult<Json<Value>>{
    let ctx=admin(a)?; let reason = body.reason.unwrap_or_default().trim().to_string();
    if reason.len()<3 { return Err(invalid("Provide a clear reason / list what information is needed")); }
    let flagged = body.flagged_docs.unwrap_or_default();
    if flagged.iter().any(|d| !DOC_TYPES.contains(&d.as_str())) { return Err(invalid("Unknown document type in flagged_docs")); }
    let mut tx=db::begin(&st.pool,&ctx).await?;
    let (scope,status,_name,owner,_)=load_for_admin(&mut tx,kind,id).await?;
    if !["pending_review","under_review"].contains(&status.as_str()) { return Err(conflict("Only submitted/under-review applications can be sent back for more info")); }
    let deadline = chrono::Utc::now() + chrono::Duration::days(MAX_DAYS_MORE_INFO);
    match kind {
        Kind::Merchant => { sqlx::query("UPDATE merchant_verifications SET status='requires_resubmission', reviewed_at=now(), reviewed_by=$2, decision_reason=$3, flagged_docs=$4, more_info_requested_at=now(), more_info_deadline_at=$5 WHERE id=$1").bind(id).bind(a.user.id).bind(&reason).bind(&flagged).bind(deadline).execute(&mut *tx).await?; }
        Kind::Supplier => { sqlx::query("UPDATE supplier_verifications SET status='requires_resubmission', reviewed_at=now(), reviewed_by=$2, decision_reason=$3, flagged_docs=$4, more_info_requested_at=now(), more_info_deadline_at=$5 WHERE id=$1").bind(id).bind(a.user.id).bind(&reason).bind(&flagged).bind(deadline).execute(&mut *tx).await?; }
    }
    push_history(&mut tx,kind,scope,id,Some(&status),"requires_resubmission",Some(a.user.id),Some(&reason)).await?;
    record_review(&mut tx,a,kind,scope,id,"request_resubmission",Some(&reason),&flagged).await?;
    notify_user(&mut tx, owner, if matches!(kind,Kind::Merchant){Some(scope)} else {None}, "verification", "More information needed for verification", &format!("{reason}\n\nPlease submit the requested information within 7 calendar days."), if matches!(kind,Kind::Merchant){"/app/verification"} else {"/supplier/verification"}).await?;
    audit::log_raw(&mut tx, Some(a.user.id), Some("platform_admin"), if matches!(kind,Kind::Merchant){Some(scope)} else {None}, "verification.request_more_info", if matches!(kind,Kind::Merchant){"verification"} else {"supplier_verification"}, Some(&id.to_string()), json!({"kind":kind.as_str(),"deadline":deadline,"flagged_docs":flagged}), a.ip.as_deref()).await?;
    tx.commit().await?; Ok(Json(json!({"status":"requires_resubmission","deadline":deadline})))
}
async fn reject_common(st:&AppState,a:&Auth,kind:Kind,id:Uuid,body:DecisionReq)->AppResult<Json<Value>>{
    let ctx=admin(a)?; let reason = body.reason.unwrap_or_default().trim().to_string();
    if reason.len()<3 { return Err(invalid("Provide a reason for rejection")); }
    let mut tx=db::begin(&st.pool,&ctx).await?;
    let (scope,status,_name,owner,_)=load_for_admin(&mut tx,kind,id).await?;
    if !["pending_review","under_review"].contains(&status.as_str()) { return Err(conflict("Only submitted/under-review applications can be rejected")); }
    match kind {
        Kind::Merchant => { sqlx::query("UPDATE merchant_verifications SET status='rejected', reviewed_at=now(), reviewed_by=$2, decision_reason=$3, flagged_docs='{}' WHERE id=$1").bind(id).bind(a.user.id).bind(&reason).execute(&mut *tx).await?; }
        Kind::Supplier => { sqlx::query("UPDATE supplier_verifications SET status='rejected', reviewed_at=now(), reviewed_by=$2, decision_reason=$3, flagged_docs='{}' WHERE id=$1").bind(id).bind(a.user.id).bind(&reason).execute(&mut *tx).await?; sqlx::query("UPDATE supplier_profiles SET status='pending' WHERE user_id=$1 AND status<>'suspended'").bind(scope).execute(&mut *tx).await?; }
    }
    push_history(&mut tx,kind,scope,id,Some(&status),"rejected",Some(a.user.id),Some(&reason)).await?;
    record_review(&mut tx,a,kind,scope,id,"reject",Some(&reason),&[]).await?;
    notify_user(&mut tx, owner, if matches!(kind,Kind::Merchant){Some(scope)} else {None}, "verification", "Your verification was rejected", &reason, if matches!(kind,Kind::Merchant){"/app/verification"} else {"/supplier/verification"}).await?;
    audit::log_raw(&mut tx, Some(a.user.id), Some("platform_admin"), if matches!(kind,Kind::Merchant){Some(scope)} else {None}, "verification.rejected", if matches!(kind,Kind::Merchant){"verification"} else {"supplier_verification"}, Some(&id.to_string()), json!({"kind":kind.as_str()}), a.ip.as_deref()).await?;
    tx.commit().await?; Ok(Json(json!({"status":"rejected"})))
}

async fn start_review_merchant(State(st): State<AppState>, a: Auth, Path(id): Path<Uuid>) -> AppResult<Json<Value>> { start_review_common(&st,&a,Kind::Merchant,id).await }
async fn start_review_supplier(State(st): State<AppState>, a: Auth, Path(id): Path<Uuid>) -> AppResult<Json<Value>> { start_review_common(&st,&a,Kind::Supplier,id).await }
async fn approve_merchant(State(st): State<AppState>, a: Auth, Path(id): Path<Uuid>) -> AppResult<Json<Value>> { approve_common(&st,&a,Kind::Merchant,id).await }
async fn approve_supplier(State(st): State<AppState>, a: Auth, Path(id): Path<Uuid>) -> AppResult<Json<Value>> { approve_common(&st,&a,Kind::Supplier,id).await }
async fn request_more_merchant(State(st): State<AppState>, a: Auth, Path(id): Path<Uuid>, Json(b): Json<DecisionReq>) -> AppResult<Json<Value>> { request_more_common(&st,&a,Kind::Merchant,id,b).await }
async fn request_more_supplier(State(st): State<AppState>, a: Auth, Path(id): Path<Uuid>, Json(b): Json<DecisionReq>) -> AppResult<Json<Value>> { request_more_common(&st,&a,Kind::Supplier,id,b).await }
async fn reject_merchant(State(st): State<AppState>, a: Auth, Path(id): Path<Uuid>, Json(b): Json<DecisionReq>) -> AppResult<Json<Value>> { reject_common(&st,&a,Kind::Merchant,id,b).await }
async fn reject_supplier(State(st): State<AppState>, a: Auth, Path(id): Path<Uuid>, Json(b): Json<DecisionReq>) -> AppResult<Json<Value>> { reject_common(&st,&a,Kind::Supplier,id,b).await }

/// Processes a pending data-deletion request by purging private document files and records.
/// Only applications that are not approved/in review may be purged; approved KYC records are retained.
async fn purge_documents_common(st: &AppState, a: &Auth, kind: Kind, id: Uuid) -> AppResult<Json<Value>> {
    let ctx = admin(a)?;
    let mut tx = db::begin(&st.pool, &ctx).await?;
    let (scope, status, owner, keys): (Uuid, String, Uuid, Vec<String>) = match kind {
        Kind::Merchant => {
            let row: (Uuid, String, Option<String>, Uuid) = sqlx::query_as("SELECT v.tenant_id, v.status, v.deletion_requested_at::text, t.owner_user_id FROM merchant_verifications v JOIN tenants t ON t.id=v.tenant_id WHERE v.id=$1 FOR UPDATE OF v").bind(id).fetch_optional(&mut *tx).await?.ok_or(AppError::NotFound)?;
            if row.2.is_none() { return Err(conflict("No document deletion request is pending for this application")); }
            let keys: Vec<String> = sqlx::query_scalar("SELECT storage_key FROM verification_documents WHERE verification_id=$1 AND status='active' AND storage_key IS NOT NULL").bind(id).fetch_all(&mut *tx).await?;
            (row.0, row.1, row.3, keys)
        }
        Kind::Supplier => {
            let row: (Uuid, String, Option<String>, Uuid) = sqlx::query_as("SELECT v.supplier_id, v.status, v.deletion_requested_at::text, v.supplier_id FROM supplier_verifications v WHERE v.id=$1 FOR UPDATE").bind(id).fetch_optional(&mut *tx).await?.ok_or(AppError::NotFound)?;
            if row.2.is_none() { return Err(conflict("No document deletion request is pending for this application")); }
            let keys: Vec<String> = sqlx::query_scalar("SELECT storage_key FROM supplier_verification_documents WHERE verification_id=$1 AND status='active' AND storage_key IS NOT NULL").bind(id).fetch_all(&mut *tx).await?;
            (row.0, row.1, row.3, keys)
        }
    };
    if !["incomplete", "rejected", "requires_resubmission"].contains(&status.as_str()) {
        return Err(conflict("Documents for approved or in-review applications must be retained; only unfinished, rejected or expired applications can be purged"));
    }
    let deleted: i64 = match kind {
        Kind::Merchant => sqlx::query("UPDATE verification_documents SET status='deleted', deleted_at=now(), storage_key=NULL WHERE verification_id=$1 AND status='active'").bind(id).execute(&mut *tx).await?.rows_affected() as i64,
        Kind::Supplier => sqlx::query("UPDATE supplier_verification_documents SET status='deleted', deleted_at=now(), storage_key=NULL WHERE verification_id=$1 AND status='active'").bind(id).execute(&mut *tx).await?.rows_affected() as i64,
    };
    match kind {
        Kind::Merchant => { sqlx::query("UPDATE merchant_verifications SET deletion_requested_at=NULL, deletion_reason=NULL, flagged_docs='{}', closed_reason='documents_deleted_on_request' WHERE id=$1").bind(id).execute(&mut *tx).await?; }
        Kind::Supplier => { sqlx::query("UPDATE supplier_verifications SET deletion_requested_at=NULL, deletion_reason=NULL, flagged_docs='{}', closed_reason='documents_deleted_on_request' WHERE id=$1").bind(id).execute(&mut *tx).await?; }
    }
    notify_user(&mut tx, owner, if matches!(kind,Kind::Merchant){Some(scope)} else {None}, "verification", "Verification documents deleted", "Your verification documents were deleted as requested.", if matches!(kind,Kind::Merchant){"/app/verification"} else {"/supplier/verification"}).await?;
    audit::log_raw(&mut tx, Some(a.user.id), Some("platform_admin"), if matches!(kind,Kind::Merchant){Some(scope)} else {None}, "verification.documents_purged", if matches!(kind,Kind::Merchant){"verification"} else {"supplier_verification"}, Some(&id.to_string()), json!({"kind":kind.as_str(),"deleted_rows":deleted,"files":keys.len()}), a.ip.as_deref()).await?;
    tx.commit().await?;
    for key in keys { remove_quiet(st, kind, &key); }
    Ok(Json(json!({"ok": true, "deleted": deleted})))
}
async fn purge_merchant(State(st): State<AppState>, a: Auth, Path(id): Path<Uuid>) -> AppResult<Json<Value>> { purge_documents_common(&st,&a,Kind::Merchant,id).await }
async fn purge_supplier(State(st): State<AppState>, a: Auth, Path(id): Path<Uuid>) -> AppResult<Json<Value>> { purge_documents_common(&st,&a,Kind::Supplier,id).await }

async fn requirements_endpoint(AxQuery(q): AxQuery<std::collections::HashMap<String,String>>) -> AppResult<Json<Value>> {
    let setup = clean_setup(q.get("business_setup").map(|s| s.as_str()).unwrap_or("online_only"))?;
    Ok(Json(requirements_payload(&setup)))
}

pub async fn expire_more_info(st: &AppState) -> AppResult<i64> {
    let ctx = DbCtx { user_id: None, role: "platform_admin".into(), tenant_id: None, supplier_id: None };
    let mut tx = db::begin(&st.pool, &ctx).await?;
    let rows: Vec<(Uuid,Uuid)> = sqlx::query_as("SELECT id, tenant_id FROM merchant_verifications WHERE status='requires_resubmission' AND more_info_deadline_at IS NOT NULL AND more_info_deadline_at < now() FOR UPDATE").fetch_all(&mut *tx).await?;
    let mut n = 0i64;
    for (id, tenant) in rows {
        sqlx::query("UPDATE merchant_verifications SET status='incomplete', closed_reason='more_info_deadline_passed' WHERE id=$1").bind(id).execute(&mut *tx).await?;
        push_history(&mut tx, Kind::Merchant, tenant, id, Some("requires_resubmission"), "incomplete", None, Some("7-day deadline passed")).await?;
        let owner: Option<Uuid> = sqlx::query_scalar("SELECT owner_user_id FROM tenants WHERE id=$1").bind(tenant).fetch_optional(&mut *tx).await?;
        if let Some(owner) = owner {
            notify_user(&mut tx, owner, Some(tenant), "verification", "Verification request expired", "The 7-day window to submit the requested information has passed. You can resume and resubmit your application in Verification.", "/app/verification").await?;
        }
        n+=1;
    }
    let rows2: Vec<(Uuid,Uuid)> = sqlx::query_as("SELECT id, supplier_id FROM supplier_verifications WHERE status='requires_resubmission' AND more_info_deadline_at IS NOT NULL AND more_info_deadline_at < now() FOR UPDATE").fetch_all(&mut *tx).await?;
    for (id, sid) in rows2 {
        sqlx::query("UPDATE supplier_verifications SET status='incomplete', closed_reason='more_info_deadline_passed' WHERE id=$1").bind(id).execute(&mut *tx).await?;
        push_history(&mut tx, Kind::Supplier, sid, id, Some("requires_resubmission"), "incomplete", None, Some("7-day deadline passed")).await?;
        notify_user(&mut tx, sid, None, "verification", "Verification request expired", "The 7-day window to submit the requested information has passed. You can resume and resubmit your application in Verification.", "/supplier/verification").await?;
        n+=1;
    }
    tx.commit().await?; Ok(n)
}

pub async fn run_verification_deadline_worker(st: AppState) {
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
        match expire_more_info(&st).await { Ok(n) if n>0 => tracing::info!("verification: closed {n} expired more-info applications"), Ok(_) => {}, Err(e)=> tracing::warn!("verification deadline worker failed: {e}") }
    }
}

pub fn routes() -> Router<AppState> {
    Router::new().layer(DefaultBodyLimit::max(9*1024*1024))
        .route("/verification/requirements", get(requirements_endpoint))
        .route("/m/verification", get(my_status_merchant))
        .route("/m/verification/business", put(save_business_merchant))
        .route("/m/verification/documents", post(upload_merchant))
        .route("/m/verification/documents/{id}", get(my_document_merchant).delete(remove_optional_merchant))
        .route("/m/verification/submit", post(submit_merchant))
        .route("/m/verification/deletion-request", post(request_deletion_merchant))

        .route("/s/verification", get(my_status_supplier))
        .route("/s/verification/business", put(save_business_supplier))
        .route("/s/verification/documents", post(upload_supplier))
        .route("/s/verification/documents/{id}", get(my_document_supplier).delete(remove_optional_supplier))
        .route("/s/verification/submit", post(submit_supplier))
        .route("/s/verification/deletion-request", post(request_deletion_supplier))

        .route("/admin/verifications/merchants", get(admin_list_merchant))
        .route("/admin/verifications/merchants/{id}", get(admin_detail_merchant))
        .route("/admin/verifications/merchants/{id}/documents/{doc}", get(admin_document_merchant))
        .route("/admin/verifications/merchants/{id}/start-review", post(start_review_merchant))
        .route("/admin/verifications/merchants/{id}/approve", post(approve_merchant))
        .route("/admin/verifications/merchants/{id}/request-more", post(request_more_merchant))
        .route("/admin/verifications/merchants/{id}/reject", post(reject_merchant))
        .route("/admin/verifications/merchants/{id}/purge-documents", post(purge_merchant))

        .route("/admin/verifications/suppliers", get(admin_list_supplier))
        .route("/admin/verifications/suppliers/{id}", get(admin_detail_supplier))
        .route("/admin/verifications/suppliers/{id}/documents/{doc}", get(admin_document_supplier))
        .route("/admin/verifications/suppliers/{id}/start-review", post(start_review_supplier))
        .route("/admin/verifications/suppliers/{id}/approve", post(approve_supplier))
        .route("/admin/verifications/suppliers/{id}/request-more", post(request_more_supplier))
        .route("/admin/verifications/suppliers/{id}/reject", post(reject_supplier))
        .route("/admin/verifications/suppliers/{id}/purge-documents", post(purge_supplier))
}
