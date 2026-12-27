# API reference (summary)

Base path `/api/v1`. JSON in and out. Errors: `{"error": {"code": "...", "message": "..."}}` with 400 (bad request), 401 (not logged in), 403 (forbidden / CSRF / tenant), 404, 409 (conflict or invalid transition), 422 (validation), 429 (rate limited).

**Authentication:** cookie session. Every non-GET request needs `X-CSRF-Token` (returned by `POST /auth/login` and `GET /auth/me`). The full endpoint list is in `openapi.json` (generic catalogue without request/response schemas).

**Lists** return `{ data, page, per_page, total }` and accept `page`, `per_page` (max 200), `q`, `sort`, `dir`, plus per-resource filters.

| Prefix | Who | Highlights |
|---|---|---|
| `/auth/*` | public / any logged-in | register-merchant (online-only dropshipping setup), register-supplier, register-customer, login, logout, me, sessions, change-password, switch-tenant, mfa/setup, mfa/enable, mfa/verify, mfa/disable, forgot-password/reset-password (reset email delivery requires SMTP configuration) |
| `/discover`, `/discover/categories`, `/discover/{slug}/{pslug}` | public | cross-store product search, filters (category, price, store), categories and public product detail for eligible storefronts only |
| `/verification/requirements` | public | online-only identity vs DTI/SEC business-registration document requirements (`business_setup=online_only`; other setups rejected) |
| `/store/{slug}/*` | public + customer | store info, products, product detail, cart, quote, checkout, support |
| `/me/*`, `/c/r/addresses` | customer | orders, order detail with tracking, cancel, sandbox pay, PayMongo pay start/verify (uses the merchant's own PayMongo credentials), return request, support, profile, notifications |
| `/m/r/{resource}` | merchant owner / staff (permission per resource) | generic permission-checked CRUD: categories, products, variants, supplier-links, locations, customers, segments, shipping-options, discounts, campaigns, automations, expenses, receivables, income, bank-lines. Writes require an active subscription |
| `/m/orders`, `/m/payments`, `/m/refunds`, `/m/returns`, `/m/purchase-orders`, `/m/shipments` | merchant | order processing, status transitions, POs, refunds, returns |
| `/m/wms/*`, `/m/crm/*`, `/m/accounting/*`, `/m/bank/*`, `/m/reports/{name}` | merchant | warehouse, CRM actions, accounting actions, bank matching, reports (`?format=csv`) |
| `/m/store`, `/m/settings`, `/m/suppliers*`, `/m/inventory*`, `/m/dashboard`, `/m/audit` | merchant | configuration and inquiry |
| `/m/verification*`, `/s/verification*` | merchant owner / supplier | KYC status, business info (including declared setup), private document upload/replace/remove, submit/resubmit, deletion request (accepted only while incomplete, rejected or awaiting resubmission) |
| `/admin/verifications/merchants*`, `/admin/verifications/suppliers*` | platform administrator | KYC review queue, detail, private document streaming, start review, approve, reject, request more info (with reasons, flagged documents and a 7-day deadline), purge documents for pending deletion requests on unfinished/rejected applications |
| `/m/subscription*` | merchant owner | subscription status/history, create PayMongo checkout, re-verify payment server-side |
| `/admin/subscription/paymongo`, `/webhooks/paymongo/subscription` | platform administrator / PayMongo webhook | configure platform PayMongo test/live keys and webhook secret; signed webhook endpoint |
| `/m/payments/paymongo*`, `/webhooks/paymongo/{slug}` | merchant owner / PayMongo webhook | configure, test or remove the merchant's own PayMongo credentials for customer online payments; signed per-merchant webhook |
| `/admin/email*` | platform administrator | email outbox status and test send (requires SMTP configuration) |
| `/s/*`, `/s/r/products` | supplier | dashboard, profile, purchase orders (accept/reject/ship), shipments, payouts, inventory, catalogue |
| `/admin/*`, `/a/r/plans` | platform administrator | dashboard, tenants (approve, reject, suspend, reactivate, deactivate), suppliers, subscriptions, transactions, marketplace, audit, settings, reports, backups |
| `/uploads`, `/files/{name}` | merchant, supplier / public | product/store image upload (2 MB, PNG/JPEG/GIF/WebP) and serving; KYC documents are never served from here |

## Status flows enforced by the backend
- **Order:** pending -> confirmed -> processing -> partially_shipped -> shipped -> delivered -> completed; cancel from pending/confirmed/processing (not after anything shipped); returned via returns.
- **Payment:** pending -> paid / failed / cancelled; paid -> partially_refunded -> refunded.
- **Purchase order:** draft -> sent -> accepted / rejected -> shipped -> received / closed; cancel before shipping.
- **Shipment:** pending -> packed -> shipped -> in_transit -> delivered / failed; failed -> shipped.
- **Return:** requested -> approved / rejected -> received -> closed. **Refund:** pending -> processed / rejected.
- **Merchant verification:** incomplete -> pending_review -> under_review -> approved / rejected / requires_resubmission; request-more sets requires_resubmission with a 7-day deadline (closed by the worker, notifying the owner). Suppliers have the same flow on `/s/verification`. Approval is refused while the tenant/account is suspended or disabled, and KYC approval never re-enables a disabled login. Document deletion requests are only accepted for incomplete/rejected/requires_resubmission applications; an administrator purges the pending request's files and marks the application closed (`documents_deleted_on_request`).
- **Subscription:** pending -> paid (server verified) -> active with period_start/period_end; expired when the paid period ends (the expiry worker notifies the owner and keeps the plan of any remaining active renewal, clearing it only when none remain). Only active, unexpired subscriptions count for write access and public discovery. A locally expired checkout is still activated if PayMongo confirms payment; cancelled checkouts are never revived. Administrator-recorded subscriptions require approved merchant verification, and cancellation records history, recomputes the tenant plan and notifies the owner.
