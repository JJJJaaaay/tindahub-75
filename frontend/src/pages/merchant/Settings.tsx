import * as React from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { get, patch, post, del, put as _p } from "@/lib/api";
import { Badge, Button, Card, CardContent, ConfirmButton, Dialog, DialogContent, Field, Input, PageHeader, Select, Spinner, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui";
import { RecordForm, ResourcePage } from "@/components/ResourcePage";
import { ListPage } from "@/components/ListPage";
import { toast } from "@/store/toast";
import { useAuth } from "@/store/auth";
import { dateOnly, peso, titleCase } from "@/lib/utils";
void _p;

const METHODS = ["cod", "gcash", "maya", "card", "bank_transfer"];
const NOTIFS = ["new_order", "payment", "low_stock", "purchase_order", "shipment", "refund"];

function StoreForm() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["m-store"], queryFn: () => get<any>("/m/store") });
  const sub = useQuery({ queryKey: ["m-subscription-status"], queryFn: () => get<any>("/m/subscription"), retry: false });
  const ver = useQuery({ queryKey: ["m-verification-status"], queryFn: () => get<any>("/m/verification"), retry: false });
  const me = useAuth((s) => s.me);
  if (q.isLoading) return <Spinner />;
  const active = !!sub.data?.active;
  const approved = ver.data?.application?.status === "approved";
  const live = q.data.is_published && approved && active;
  return (
    <Card><CardContent className="p-5">
      <p className="mb-3 text-sm text-muted-foreground">Your storefront is at <code>/s/{me?.tenant?.slug}</code>. {q.data.is_published ? <Badge tone="green">published</Badge> : <Badge tone="amber">not published</Badge>}</p>
      <div className="mb-4 grid gap-2 rounded-lg border border-border/70 bg-muted/25 p-3 text-xs sm:grid-cols-3">
        <div><p className="text-muted-foreground">Verification</p><p className="mt-0.5 font-semibold">{approved ? "Approved" : "Required"}</p>{!approved && <Link className="text-primary underline" to="/app/verification">Complete KYC</Link>}</div>
        <div><p className="text-muted-foreground">Subscription</p><p className="mt-0.5 font-semibold">{active ? "Active" : "Required"}</p>{!active && <Link className="text-primary underline" to="/app/subscription">Choose a plan</Link>}</div>
        <div><p className="text-muted-foreground">Discovery</p><p className="mt-0.5 font-semibold">{live ? "Eligible & live" : "Hidden until ready"}</p>{live && <Link className="text-primary underline" to={`/s/${me?.tenant?.slug}`}>Visit store</Link>}</div>
      </div>
      <RecordForm row={q.data} fields={[
        { name: "name", label: "Store name", type: "text", required: true }, { name: "tagline", label: "Tagline", type: "text" }, { name: "logo_url", label: "Logo", type: "image" }, { name: "banner_url", label: "Banner", type: "image" },
        { name: "description", label: "About the store", type: "textarea" }, { name: "contact_email", label: "Contact email", type: "text" }, { name: "phone", label: "Contact phone", type: "text" }, { name: "address", label: "Address", type: "text" },
        { name: "theme_color", label: "Brand color (hex)", type: "text", hint: "Example: #0f766e" }, { name: "policies", label: "Store policies (returns, shipping, warranty)", type: "textarea" },
        { name: "is_published", label: "Publish my store (appears in Discover once verification and subscription are active)", type: "checkbox" },
      ]} onSubmit={async (p) => { await patch("/m/store", p); toast.success("Store saved"); void qc.invalidateQueries({ queryKey: ["m-store"] }); }} />
    </CardContent></Card>
  );
}

function BusinessForm() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["m-settings"], queryFn: () => get<any>("/m/settings") });
  const [methods, setMethods] = React.useState<string[] | null>(null);
  const [prefs, setPrefs] = React.useState<Record<string, boolean> | null>(null);
  if (q.isLoading) return <Spinner />;
  const m = methods ?? q.data.enabled_payment_methods; const n = prefs ?? q.data.notify_prefs;
  return (
    <Card><CardContent className="space-y-6 p-5">
      <RecordForm row={q.data} fields={[
        { name: "currency", label: "Currency (ISO code)", type: "text", required: true }, { name: "tax_name", label: "Tax name", type: "text", required: true }, { name: "tax_rate", label: "Tax rate (%)", type: "number", required: true, hint: "Nothing is hard-coded. Set the rate that applies to your business." },
        { name: "tax_inclusive", label: "Prices already include tax", type: "checkbox" }, { name: "fiscal_year_start_month", label: "Fiscal year starts (month 1-12)", type: "number" }, { name: "payment_terms_days", label: "Default supplier payment terms (days)", type: "number" },
        { name: "low_stock_default", label: "Default low-stock threshold", type: "number" },
        { name: "out_of_stock_behavior", label: "When an item is out of stock", type: "select", required: true, options: [["show_unavailable", "Show as unavailable"], ["hide", "Hide from the store"], ["backorder", "Allow backorders"]] },
        { name: "reservation_rule", label: "Reserve stock", type: "select", required: true, options: [["on_order", "As soon as the order is placed"], ["on_payment", "Only after payment"]] },
        { name: "auto_confirm_orders", label: "Auto-confirm cash-on-delivery orders when stock is available", type: "checkbox" },
        { name: "loyalty_points_per_peso", label: "Loyalty points earned per ₱1", type: "number" }, { name: "loyalty_peso_per_point", label: "Peso value of one point", type: "number" },
        { name: "bank_transfer_instructions", label: "Bank transfer instructions shown at checkout", type: "textarea" },
      ]} onSubmit={async (p) => { await patch("/m/settings", { ...p, enabled_payment_methods: m, notify_prefs: n }); toast.success("Settings saved"); void qc.invalidateQueries({ queryKey: ["m-settings"] }); }} />
      <fieldset className="space-y-2"><legend className="text-sm font-medium">Payment methods offered at checkout</legend>
        <p className="text-xs text-muted-foreground">GCash, Maya and card run in <strong>test mode</strong> (no real money) through a built-in sandbox. COD and bank transfer are recorded manually.</p>
        <div className="flex flex-wrap gap-4">{METHODS.map((x) => <label key={x} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={m.includes(x)} onChange={(e) => setMethods(e.target.checked ? [...m, x] : m.filter((y: string) => y !== x))} />{titleCase(x)}</label>)}</div></fieldset>
      <fieldset className="space-y-2"><legend className="text-sm font-medium">In-app notifications</legend>
        <div className="flex flex-wrap gap-4">{NOTIFS.map((x) => <label key={x} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!n[x]} onChange={(e) => setPrefs({ ...n, [x]: e.target.checked })} />{titleCase(x)}</label>)}</div>
        <p className="text-xs text-muted-foreground">Click “Save” above to apply payment and notification choices.</p></fieldset>
    </CardContent></Card>
  );
}

function PaymongoConfig() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["m-paymongo"], queryFn: () => get<any>("/m/payments/paymongo"), retry: false });
  const [secret, setSecret] = React.useState("");
  const [webhook, setWebhook] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["m-paymongo"] });
  return (
    <Card><CardContent className="space-y-4 p-5">
      <div>
        <p className="text-sm font-semibold">Customer online payments (PayMongo)</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Enable real GCash, Maya and card checkout on your storefront using your own PayMongo credentials. Until configured, online orders use the built-in test payment screen. Customers are never charged a merchant subscription fee here.</p>
      </div>
      {q.isLoading ? <Spinner /> : (
        <>
          <div className="grid gap-2 rounded-lg border border-border/70 bg-muted/25 p-3 text-xs sm:grid-cols-3">
            <div><p className="text-muted-foreground">Status</p><p className="mt-0.5 font-semibold">{q.data?.configured ? <Badge tone="green">configured</Badge> : <Badge tone="amber">not configured</Badge>}</p></div>
            <div><p className="text-muted-foreground">Mode</p><p className="mt-0.5 font-semibold">{q.data?.configured ? (q.data.live_mode ? "Live" : "Test") : "—"}</p>{q.data?.secret_key_hint && <p className="text-muted-foreground">{q.data.secret_key_hint}</p>}</div>
            <div><p className="text-muted-foreground">Webhook secret</p><p className="mt-0.5 font-semibold">{q.data?.webhook_configured ? "Set" : "Not set"}</p></div>
          </div>
          {q.data?.webhook_url && <div className="text-xs text-muted-foreground">Webhook URL: <code className="rounded bg-muted px-1.5 py-0.5 text-foreground">{q.data.webhook_url}</code> — register this in your PayMongo dashboard for automatic payment settlement.</div>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Secret key" htmlFor="pm-secret" hint="Starts with sk_test_ or sk_live_"><Input id="pm-secret" type="password" autoComplete="off" placeholder="sk_test_…" value={secret} onChange={(e) => setSecret(e.target.value)} /></Field>
            <Field label="Webhook secret (optional)" htmlFor="pm-webhook" hint="Starts with whsk_"><Input id="pm-webhook" type="password" autoComplete="off" placeholder="whsk_…" value={webhook} onChange={(e) => setWebhook(e.target.value)} /></Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button loading={busy} disabled={!secret.trim()} onClick={async () => {
              setBusy(true);
              try { await post("/m/payments/paymongo", { secret_key: secret.trim(), webhook_secret: webhook.trim() }); toast.success("PayMongo credentials saved"); setSecret(""); setWebhook(""); refresh(); }
              catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
            }}>Save credentials</Button>
            <Button variant="outline" disabled={!q.data?.configured} onClick={async () => { try { const r = await post<any>("/m/payments/paymongo/test", {}); toast.success(r.ok ? "PayMongo connection verified" : "Connection check failed"); } catch (e) { toast.error((e as Error).message); } }}>Test connection</Button>
            {q.data?.configured && <ConfirmButton title="Remove PayMongo credentials?" description="Online orders will fall back to the built-in test payment screen until credentials are saved again." onConfirm={async () => { try { await del("/m/payments/paymongo"); toast.success("PayMongo credentials removed"); refresh(); } catch (e) { toast.error((e as Error).message); } }}>Remove</ConfirmButton>}
          </div>
        </>
      )}
    </CardContent></Card>
  );
}

export default function Settings() {
  const can = useAuth((s) => s.can);
  return (
    <>
      <PageHeader title="Settings" description="Store profile, business preferences, payments, shipping, and promotions. Saved per business." />
      <Tabs defaultValue="store"><TabsList>{[["store", "Store"], ["business", "Business & orders"], ["payments", "Payments"], ["shipping", "Shipping"], ["promos", "Coupons"]].map(([v, l]) => <TabsTrigger key={v} value={v}>{l}</TabsTrigger>)}</TabsList>
        <TabsContent value="store">{can("settings.view") ? <StoreForm /> : null}</TabsContent>
        <TabsContent value="business">{can("settings.view") ? <BusinessForm /> : null}</TabsContent>
        <TabsContent value="payments">{can("settings.view") ? <PaymongoConfig /> : null}</TabsContent>
        <TabsContent value="shipping"><ResourcePage embedded title="Shipping options" scope="m" name="shipping-options" perm="settings" singular="shipping option"
          fields={[{ name: "name", label: "Name", type: "text", required: true }, { name: "kind", label: "Kind", type: "select", required: true, defaultValue: "standard", options: ["standard", "express", "same_day", "local", "pickup", "custom"].map((x) => [x, titleCase(x)] as [string, string]) }, { name: "fee", label: "Fee", type: "number", defaultValue: 0 }, { name: "free_over", label: "Free shipping above", type: "number" }, { name: "provider", label: "Courier / provider", type: "text" }, { name: "est_days", label: "Estimated days", type: "number" }, { name: "provinces", label: "Only deliver to provinces (comma separated)", type: "tags", hint: "Leave empty to deliver everywhere" }, { name: "active", label: "Active", type: "checkbox", defaultValue: true }]}
          columns={[{ key: "name", label: "Option" }, { key: "kind", label: "Kind", render: (r) => <Badge tone="gray">{r.kind}</Badge> }, { key: "fee", label: "Fee", align: "right", render: (r) => peso(r.fee) }, { key: "free_over", label: "Free over", align: "right", render: (r) => (r.free_over ? peso(r.free_over) : "—") }, { key: "est_days", label: "Days" }, { key: "active", label: "Status", render: (r) => <Badge>{r.active ? "active" : "off"}</Badge> }]} /></TabsContent>
        <TabsContent value="promos"><ResourcePage embedded title="Coupons" description="Validated on the server at checkout." scope="m" name="discounts" perm="promotions" singular="coupon"
          fields={[{ name: "code", label: "Code", type: "text", required: true }, { name: "name", label: "Name", type: "text", required: true }, { name: "kind", label: "Type", type: "select", required: true, options: [["percent", "Percent off"], ["fixed", "Fixed amount off"], ["free_shipping", "Free shipping"]] }, { name: "value", label: "Value", type: "number", defaultValue: 0 }, { name: "min_purchase", label: "Minimum purchase", type: "number", defaultValue: 0 }, { name: "usage_limit", label: "Usage limit", type: "number" }, { name: "starts_at", label: "Starts", type: "datetime" }, { name: "ends_at", label: "Ends", type: "datetime" }, { name: "product_id", label: "Only this product", type: "lookup", lookup: { endpoint: "/m/r/products", label: (r) => r.name } }, { name: "category_id", label: "Only this category", type: "lookup", lookup: { endpoint: "/m/r/categories", label: (r) => r.name } }, { name: "active", label: "Active", type: "checkbox", defaultValue: true }]}
          columns={[{ key: "code", label: "Code", render: (r) => <span className="font-mono font-medium">{r.code}</span> }, { key: "kind", label: "Type" }, { key: "value", label: "Value", align: "right" }, { key: "used_count", label: "Used", render: (r) => `${r.used_count}${r.usage_limit ? ` / ${r.usage_limit}` : ""}` }, { key: "ends_at", label: "Ends", render: (r) => dateOnly(r.ends_at) }, { key: "active", label: "Status", render: (r) => <Badge>{r.active ? "active" : "off"}</Badge> }]} /></TabsContent>
      </Tabs>
    </>
  );
}
void ListPage; void Field; void Input; void Select; void Button; void ConfirmButton; void Dialog; void DialogContent; void post; void del;
