# Security architecture and test results

## Controls implemented
| Area | What is implemented |
|---|---|
| Passwords | Argon2id, per-password salt, policy (10+ chars, letter and number, not containing the email name), hashing off the async runtime, dummy hash for unknown emails to flatten timing |
| Sessions | Server-side. 256-bit random token, only its SHA-256 is stored. Cookie `HttpOnly`, `SameSite=Lax`, `Secure` + `__Host-` prefix in production. Absolute (8 h) and idle (2 h) expiry. New id on login, MFA and password change; rotated every 15 min with a 60 s grace for in-flight requests. Revoke one or all (password change). Logout revokes server-side. Nothing sensitive in localStorage/sessionStorage |
| CSRF | Session-bound token required in `X-CSRF-Token` on every unsafe request, plus `Origin` check against the allowlist or same host |
| Brute force | 5 failed logins lock the account for 15 min; per-IP limiter on login, registration, MFA verify and password change; generic error message |
| MFA | TOTP (RFC 6238, tested against the RFC vector). Secret encrypted at rest with AES-256-GCM. Replay protection (a time step can be used once), 8 hashed one-time recovery codes. Required for the platform administrator (can be switched off for local development only) |
| Authorization | Backend role checks + permission codes (`resource.action`) on every endpoint, owner = all permissions, staff = their role. Staff cannot grant permissions they do not hold. Tenant comes from the session's membership, never from the request |
| Tenant isolation | Transaction-scoped RLS (see DATABASE.md), composite foreign keys, API refuses to start with a superuser/BYPASSRLS database role |
| Input | Parameterized SQL only. Column and sort names come from static allowlists. Unknown JSON fields are rejected (no mass assignment). Request body limit 6 MB. Strings capped |
| XSS | React escapes output; strict CSP (`script-src 'self'`), `nosniff`, `X-Frame-Options: DENY`, referrer policy, permissions policy, HSTS in production |
| Uploads | Product/store images only, type decided from file signature, 2 MB limit, random file names, stored outside the web root and served with fixed content type |
| Private KYC documents | Stored under `VERIFICATION_DIR` (outside the web root) with random keys; type decided from file signature (JPG/PNG/PDF), images up to 5 MB and PDFs up to 8 MB, SHA-256 recorded. Streamed only to the owning applicant or platform administrator; admin document views are audited |
| Verification workflow | Role-scoped endpoints and RLS (including corrected supplier verification policies in migration `0009`); DB triggers block self-approval, editing locked documents and status reverts; admin review actions require reasons, record reviewer/flag lists and are audited; request-more sets a 7-day deadline closed by a worker; approval is refused for suspended tenants and disabled supplier accounts and never re-enables a disabled login; document deletion requests are only accepted for unfinished/rejected/expired applications and are fulfilled by an audited administrator purge that removes files and storage keys |
| Subscriptions | Platform PayMongo keys and webhook secret are encrypted at rest with AES-256-GCM (`MFA_ENC_KEY`) and readable/writable only by the platform administrator. Merchants can create pending checkouts for their own tenant but cannot update checkout status or insert payment/subscription rows. Activation requires server-side PayMongo API verification or a valid HMAC webhook, with amount validation, idempotency and audit logs; webhook settlement and event recording share one transaction. Expired local checkouts may still activate on verified payment; cancelled ones never do. Live keys require an `https://` `PUBLIC_BASE_URL`. Administrator-recorded subscriptions require approved merchant verification; cancellation is audited, notifies the owner and recomputes the plan |
| Public discovery | Curated `SECURITY DEFINER` DB functions return only public store/product/variant fields and only for eligible stores (published store, active tenant, approved verification, active unexpired paid subscription); base tables remain protected by RLS |
| CORS | Origin allowlist with credentials |
| Audit | Login success/failure, logout, MFA events, session revocation, staff/role/permission changes, merchant/supplier approval and suspension, product/inventory/order/payment/refund/PO/shipment changes, admin views of platform transactions. Secrets are redacted before storage. Audit rows cannot be changed by the app |
| Dependencies | Locked via `Cargo.lock` / `package-lock.json`. `npm audit` is clean. `cargo audit` was not run (see limitations) |

## Test results (verified for this change set)
| Suite | Result |
|---|---|
| `cargo test --lib` unit tests (TOTP vector, password policy, crypto round-trip, Argon2id, CSV injection, permission catalogue, etc.) | 12 passed |
| `cargo test --test rls` database tests (`backend/tests/rls.rs`: no-context = no rows, cross-tenant read/write blocked, context isolation, customers blind to merchant tables, composite FK, append-only audit, exact decimals, supplier KYC RLS/triggers, subscription/payment/credential ownership, public discovery eligibility and field curation) | 12 passed |
| `cargo test --test flows` worker tests (`backend/tests/flows.rs`: subscription expiry plan preservation/clearing + owner notifications, idempotency; 7-day KYC deadline expiry for merchants/suppliers + history + notifications, idempotency) | 2 passed |
| Custom API end-to-end script (`.opencode-tmp/e2e.js`, run against local API + PostgreSQL + fake PayMongo: auth/CSRF, merchant and supplier KYC flows with request-more/resubmit/approve, deletion request + admin purge + retention guards, suspended/disabled approval guards, subscription checkout/verify/webhook/idempotency/underpayment, late activation of a locally expired checkout, admin subscription create/cancel, subscription write gating, cross-tenant checks, discovery curation + unpublished hiding, supplier catalogue, cart/checkout, COD + dropship PO, sandbox online payment, returns/refunds, reports/audit/notifications) | 36 / 36 steps passed |
| Headless Edge (CDP) browser smoke test against the built frontend served by the API (Discover list/detail, merchant Subscription, merchant Verification approved/pending-deletion states, admin Verification queue search/review/document purge confirm, admin Subscriptions PayMongo configuration) | 7 / 7 steps passed, no console/runtime errors |
| `frontend` Vitest component/unit tests | 10 passed |
| `tsc --noEmit` and `vite build` | succeeded (chunk-size warning only) |

## Earlier suites (from before POS removal, KYC and subscriptions)
`scripts/e2e.py` (185 checks), `scripts/security_extra.py` (23 checks), `scripts/browser_qa.py` (90 checks), `scripts/browser_flows.py` (17 flows), and `scripts/a11y_qa.py` (29 pages) documented previous builds. They were **not** rerun after this change set; they still reference POS endpoints/pages and pre-subscription flows, so they need updating before being used as regression gates. Likewise `npm audit` and `cargo audit` were not rerun here.

## Known limitations (not hidden)
- `cargo audit` was not run (the tool was not available in the build environment); run it before deployment.
- Live PayMongo credentials and webhook delivery were not tested; only the local fake PayMongo protocol was exercised. SMTP delivery was not tested against a real server.
- Not tested: behaviour under load, Chrome/Safari and real-device passes, a full real-browser/accessibility regression beyond the headless Edge smoke test of the new Discover/Subscription/Verification/Admin pages, a third-party penetration test, TLS termination.
- Login rate limiting is in-memory per API process; run behind a shared limiter if you run several instances.
- Uploaded product/store images are not tied to an owner record and are publicly readable by their unguessable URL. KYC documents are separate private files under `VERIFICATION_DIR`; they rely on OS-level directory permissions and must be backed up securely.
- Verification deadline and subscription expiry workers run in-process; there is no external scheduler.
- `pos_*` database tables/objects remain from earlier migrations even though POS code and API routes were removed; stale `pos.*` role permissions are cleaned by migration `0008`.
- WebAuthn/passkeys are not implemented. Refresh-token flows are not implemented because the browser app uses sessions only.
- Self-service password reset endpoints exist (`/auth/forgot-password`, `/auth/reset-password`, 30-minute single-use tokens, sessions revoked on reset, audited), but real SMTP delivery was not verified. Without SMTP configured, forgot-password returns success with `email_enabled: false` and no reset is sent. Business owners can reset staff passwords, and the platform administrator resets business owners' and suppliers' passwords (temporary password, sessions revoked, audited).
- Permissions and tenant status are re-read on every request, so role changes, staff disabling and merchant suspension take effect immediately (tested). There is no push logout of an already-open browser tab beyond the next request failing.
