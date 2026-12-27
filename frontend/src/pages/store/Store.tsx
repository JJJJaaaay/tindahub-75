import * as React from "react";
import { Link, NavLink, Outlet, useNavigate, useOutletContext, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LogOut, Minus, Plus, ShoppingCart, Store as StoreIcon, Trash2, User } from "lucide-react";
import { get, post, put, del, qs } from "@/lib/api";
import { useAuth } from "@/store/auth";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, EmptyState, ErrorBox, Field, Input, Pagination, SafeImage, Select, Spinner } from "@/components/ui";
import { useDebounced } from "@/components/ListPage";
import { toast } from "@/store/toast";
import { num, peso, titleCase } from "@/lib/utils";

interface StoreCtx { slug: string; store: any }
export const useStore = () => useOutletContext<StoreCtx>();

export function StoreLayout() {
  const { slug = "" } = useParams();
  const me = useAuth((s) => s.me);
  const setMe = useAuth((s) => s.setMe);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ["store", slug], queryFn: () => get<any>(`/store/${slug}`), retry: false });
  const isCustomer = me?.user.role === "customer";
  const cart = useQuery({ queryKey: ["cart", slug], queryFn: () => get<any>(`/store/${slug}/cart`), enabled: isCustomer });
  const count = (cart.data?.items ?? []).reduce((s: number, i: any) => s + num(i.qty), 0);
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-accent/50 to-background px-4 text-center"><StoreIcon className="mb-3 h-12 w-12 text-muted-foreground" /><h1 className="text-xl font-semibold">Store not found</h1><p className="mt-2 max-w-sm text-sm text-muted-foreground">This store link does not exist or the store is not open right now.</p><div className="mt-6 flex gap-3"><Button asChild><Link to="/discover">Discover products</Link></Button><Button asChild variant="outline"><Link to="/">Back to TindaHUB</Link></Button></div></div>;
  const s = q.data;
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="sticky top-0 z-30 border-b border-border/60 bg-card/95 shadow-sm backdrop-blur">
        <div className="container flex h-16 items-center justify-between gap-3">
          <Link to={`/s/${slug}`} className="flex items-center gap-2 font-semibold">
            <SafeImage src={s.logo_url} alt="" className="h-9 w-9 rounded-lg object-cover" fallback={<span className="flex h-9 w-9 items-center justify-center rounded-lg text-white" style={{ background: s.theme_color }}><StoreIcon className="h-5 w-5" aria-hidden /></span>} />
            <span className="truncate">{s.name}</span>
          </Link>
          <nav aria-label="Store" className="flex items-center gap-1 text-sm">
            <Button asChild variant="ghost" size="sm"><Link to="/discover" className="hidden sm:inline-flex">Discover</Link></Button>
            <Button asChild variant="ghost" size="sm"><NavLink to={`/s/${slug}/cart`} aria-label={`Cart, ${count} items`} className="relative"><ShoppingCart className="h-4 w-4" /><span className="hidden sm:inline">Cart</span>{count > 0 && <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] text-white">{count}</span>}</NavLink></Button>
            {isCustomer ? <Button asChild variant="ghost" size="sm"><Link to="/account/orders"><User className="h-4 w-4" /><span className="hidden sm:inline">My account</span></Link></Button> : null}
            {me && <Button variant="outline" size="sm" onClick={async () => { await post("/auth/logout").catch(() => null); setMe(null); qc.clear(); navigate("/"); }}><LogOut className="h-4 w-4" /><span className="hidden sm:inline">Log out</span></Button>}
            {!me && <Button size="sm" onClick={() => navigate(`/login?next=${encodeURIComponent(`/s/${slug}`)}`)}>Log in</Button>}
          </nav>
        </div>
      </header>
      {s.banner_url && <SafeImage src={s.banner_url} alt="" className="h-40 w-full object-cover sm:h-56" fallback={null} />}
      <main className="container flex-1 py-8"><Outlet context={{ slug, store: s } satisfies StoreCtx} /></main>
      <footer className="border-t bg-card py-8 text-sm text-muted-foreground"><div className="container grid gap-6 sm:grid-cols-3"><div><p className="font-semibold text-foreground">{s.name}</p><p className="mt-1">{s.description}</p></div><div><p className="font-semibold text-foreground">Contact</p><p className="mt-1">{s.contact_email}</p><p>{s.phone}</p><p>{s.address}</p></div><div><p className="font-semibold text-foreground">Store policies</p><p className="mt-1 whitespace-pre-line">{s.policies || "No policies posted."}</p></div></div><div className="container mt-6 flex flex-wrap items-center justify-between gap-2 border-t pt-4 text-xs"><span>Powered by TindaHUB</span><Link className="hover:text-foreground" to="/discover">Browse more stores</Link></div></footer>
    </div>
  );
}

export function StoreHome() {
  const { slug, store } = useStore();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = React.useState(params.get("q") ?? ""); const dq = useDebounced(q);
  const page = Number(params.get("page") ?? 1);
  const category = params.get("category") ?? ""; const sort = params.get("sort") ?? "newest"; const featured = params.get("featured") ?? "";
  const set = (k: string, v: string) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); if (k !== "page") n.delete("page"); setParams(n); };
  const products = useQuery({ queryKey: ["products", slug, dq, category, sort, featured, page], queryFn: () => get<any>(`/store/${slug}/products` + qs({ q: dq, category, sort, featured, page })), placeholderData: (p) => p });
  return (
    <>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <div className="min-w-[200px] flex-1"><Input aria-label="Search products" placeholder="Search products" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Select aria-label="Category" className="w-44" value={category} onChange={(e) => set("category", e.target.value)}><option value="">All categories</option>{store.categories.map((c: any) => <option key={c.id} value={c.slug}>{c.name}</option>)}</Select>
        <Select aria-label="Sort" className="w-44" value={sort} onChange={(e) => set("sort", e.target.value)}><option value="newest">Newest</option><option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option><option value="name">Name</option></Select>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={featured === "true"} onChange={(e) => set("featured", e.target.checked ? "true" : "")} />Featured only</label>
      </div>
      {products.isLoading ? <Spinner /> : products.isError ? <ErrorBox error={products.error} /> : products.data.data.length === 0 ? <EmptyState title="No products found" hint="Try a different search or category." /> : (
        <>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{products.data.data.map((p: any) => (
            <li key={p.id}><Link to={`/s/${slug}/p/${p.slug}`} className="group block overflow-hidden rounded-xl border bg-card shadow-sm transition duration-200 hover:-translate-y-1 hover:shadow-lg">
              <div className="aspect-square overflow-hidden bg-muted"><SafeImage src={p.image} alt={p.name} className="h-full w-full object-cover transition duration-300 group-hover:scale-105" fallback={<div className="flex h-full items-center justify-center bg-gradient-to-br from-accent to-muted text-muted-foreground"><StoreIcon className="h-8 w-8" /></div>} /></div>
              <div className="space-y-1 p-3.5"><p className="line-clamp-2 text-sm font-medium">{p.name}</p><p className="text-sm font-semibold text-primary">{p.min_price === p.max_price ? peso(p.min_price, store.currency) : `From ${peso(p.min_price, store.currency)}`}</p>{!p.in_stock && <Badge tone="red">Out of stock</Badge>}</div></Link></li>
          ))}</ul>
          <Card className="mt-4"><Pagination page={products.data.page} perPage={products.data.per_page} total={products.data.total} onPage={(n) => set("page", String(n))} /></Card>
        </>
      )}
    </>
  );
}

export function ProductPage() {
  const { slug, store } = useStore();
  const { pslug = "" } = useParams();
  const me = useAuth((s) => s.me);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["product", slug, pslug], queryFn: () => get<any>(`/store/${slug}/products/${pslug}`) });
  const [variant, setVariant] = React.useState<string>(""); const [qty, setQty] = React.useState(1); const [img, setImg] = React.useState(0);
  const add = useMutation({ mutationFn: (v: any) => put(`/store/${slug}/cart`, { variant_id: v, qty }), onSuccess: () => { toast.success("Added to cart"); void qc.invalidateQueries({ queryKey: ["cart", slug] }); }, onError: (e: Error) => toast.error(e.message) });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <EmptyState title="Product not found" action={<Button asChild><Link to={`/s/${slug}`}>Back to store</Link></Button>} />;
  const p = q.data; const v = p.variants.find((x: any) => x.id === (variant || p.variants[0]?.id));
  return (
    <div className="grid gap-8 md:grid-cols-2">
      <div><div className="aspect-square overflow-hidden rounded-2xl border bg-muted shadow-sm"><SafeImage src={p.images[img] ?? v?.image_url} alt={p.name} className="h-full w-full object-cover" fallback={<div className="flex h-full items-center justify-center bg-gradient-to-br from-accent to-muted text-muted-foreground"><StoreIcon className="h-12 w-12" /></div>} /></div>
        {p.images.length > 1 && <div className="mt-3 flex gap-2">{p.images.map((u: string, i: number) => <button key={u} aria-label={`Image ${i + 1}`} onClick={() => setImg(i)} className={`h-16 w-16 overflow-hidden rounded-lg border transition ${i === img ? "ring-2 ring-ring" : "hover:border-primary"}`}><SafeImage src={u} alt="" className="h-full w-full object-cover" fallback={<span className="grid h-full w-full place-items-center bg-muted text-muted-foreground"><StoreIcon className="h-5 w-5" /></span>} /></button>)}</div>}</div>
      <div className="space-y-4">
        {p.category && <Link className="text-xs uppercase tracking-wide text-muted-foreground" to={`/s/${slug}?category=${p.category.slug}`}>{p.category.name}</Link>}
        <h1 className="text-2xl font-semibold">{p.name}</h1>
        <p className="text-2xl font-semibold">{v ? peso(v.price, store.currency) : ""}</p>
        {p.variants.length > 1 && <Field label="Option" htmlFor="var"><Select id="var" value={v?.id} onChange={(e) => setVariant(e.target.value)}>{p.variants.map((x: any) => <option key={x.id} value={x.id}>{x.name} — {peso(x.price, store.currency)}{x.in_stock ? "" : " (out of stock)"}</option>)}</Select></Field>}
        {v && <p className="text-sm">{v.in_stock ? <span className="text-emerald-700 dark:text-emerald-300">{v.low_stock ? "Only a few left" : "In stock"}</span> : <span className="text-destructive">Out of stock</span>}</p>}
        <div className="flex items-end gap-3"><Field label="Quantity" htmlFor="qty"><Input id="qty" type="number" min={1} max={99} className="w-24" value={qty} onChange={(e) => setQty(Math.max(1, Math.min(99, num(e.target.value))))} /></Field>
          <Button size="lg" disabled={!v || !v.in_stock} loading={add.isPending} onClick={() => { if (!me) { navigate(`/login?next=${encodeURIComponent(`/s/${slug}/p/${pslug}`)}`); return; } if (me.user.role !== "customer") { toast.error("Log in with a customer account to shop"); return; } add.mutate(v.id); }}>Add to cart</Button></div>
        {p.description && <div><h2 className="mb-1 text-sm font-semibold">Description</h2><p className="whitespace-pre-line text-sm text-muted-foreground">{p.description}</p></div>}
        {Object.keys(p.attributes ?? {}).length > 0 && <dl className="grid grid-cols-2 gap-1 text-sm">{Object.entries(p.attributes).map(([k, val]) => <React.Fragment key={k}><dt className="text-muted-foreground">{titleCase(k)}</dt><dd>{String(val)}</dd></React.Fragment>)}</dl>}
      </div>
    </div>
  );
}

function RequireCustomer({ children, slug }: { children: React.ReactNode; slug: string }) {
  const me = useAuth((s) => s.me); const navigate = useNavigate();
  React.useEffect(() => { if (!me) navigate(`/login?next=${encodeURIComponent(window.location.pathname)}`); }, [me, navigate]);
  if (!me) return <Spinner />;
  if (me.user.role !== "customer") return <EmptyState title="Customer account needed" hint="Merchants, suppliers and administrators cannot place orders. Register or log in as a customer." action={<Button asChild><Link to={`/s/${slug}`}>Back to store</Link></Button>} />;
  return <>{children}</>;
}

export function CartPage() {
  const { slug, store } = useStore();
  const qc = useQueryClient();
  return <RequireCustomer slug={slug}><CartInner slug={slug} store={store} qc={qc} /></RequireCustomer>;
}
function CartInner({ slug, store, qc }: { slug: string; store: any; qc: ReturnType<typeof useQueryClient> }) {
  const q = useQuery({ queryKey: ["cart", slug], queryFn: () => get<any>(`/store/${slug}/cart`) });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["cart", slug] });
  const set = async (variant_id: string, qty: number) => { try { await put(`/store/${slug}/cart`, { variant_id, qty }); refresh(); } catch (e) { toast.error((e as Error).message); } };
  if (q.isLoading) return <Spinner />;
  const items: any[] = q.data?.items ?? [];
  return (
    <><h1 className="mb-4 text-2xl font-semibold">Your cart</h1>
      {items.length === 0 ? <EmptyState title="Your cart is empty" action={<Button asChild><Link to={`/s/${slug}`}>Browse products</Link></Button>} /> : (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2"><ul className="divide-y">{items.map((i) => (
            <li key={i.variant_id} className="flex items-center gap-3 p-3"><div className="h-16 w-16 shrink-0 overflow-hidden rounded-md bg-muted"><SafeImage src={i.image} alt="" className="h-full w-full object-cover" fallback={null} /></div>
              <div className="min-w-0 flex-1"><Link to={`/s/${slug}/p/${i.product_slug}`} className="block truncate text-sm font-medium hover:underline">{i.name}</Link><p className="text-xs text-muted-foreground">{i.variant} · {peso(i.price, store.currency)}</p>{!i.sellable && <p className="text-xs text-destructive">No longer available</p>}{i.available !== null && num(i.available) < num(i.qty) && <p className="text-xs text-destructive">Only {i.available} left</p>}</div>
              <div className="flex items-center gap-1"><Button size="icon" variant="outline" aria-label="Decrease quantity" onClick={() => set(i.variant_id, num(i.qty) - 1)}><Minus className="h-3 w-3" /></Button><span className="w-7 text-center tabular-nums">{i.qty}</span><Button size="icon" variant="outline" aria-label="Increase quantity" onClick={() => set(i.variant_id, num(i.qty) + 1)}><Plus className="h-3 w-3" /></Button></div>
              <span className="w-24 text-right text-sm font-medium tabular-nums">{peso(num(i.price) * num(i.qty), store.currency)}</span><Button size="icon" variant="ghost" aria-label={`Remove ${i.name}`} onClick={() => set(i.variant_id, 0)}><Trash2 className="h-4 w-4" /></Button></li>))}</ul></Card>
          <Card className="h-fit"><CardHeader><CardTitle>Summary</CardTitle></CardHeader><CardContent className="space-y-3 text-sm"><div className="flex justify-between"><span>Subtotal</span><strong>{peso(q.data.subtotal, store.currency)}</strong></div><p className="text-xs text-muted-foreground">Shipping, coupons and tax are calculated at checkout.</p><Button asChild className="w-full" size="lg"><Link to={`/s/${slug}/checkout`}>Checkout</Link></Button></CardContent></Card>
        </div>)}</>
  );
}

export function CheckoutPage() {
  const { slug, store } = useStore();
  return <RequireCustomer slug={slug}><CheckoutInner slug={slug} store={store} /></RequireCustomer>;
}
function CheckoutInner({ slug, store }: { slug: string; store: any }) {
  const navigate = useNavigate(); const qc = useQueryClient();
  const addrs = useQuery({ queryKey: ["addresses"], queryFn: () => get<any>("/c/r/addresses?per_page=50") });
  const [addrId, setAddrId] = React.useState(""); const [form, setForm] = React.useState({ recipient: "", phone: "", line1: "", city: "", province: "" });
  const [ship, setShip] = React.useState(store.shipping_options[0]?.id ?? ""); const [pay, setPay] = React.useState(store.payment_methods[0] ?? ""); const [coupon, setCoupon] = React.useState(""); const [applied, setApplied] = React.useState(""); const [notes, setNotes] = React.useState(""); const [err, setErr] = React.useState(""); const [busy, setBusy] = React.useState(false);
  const chosen = addrs.data?.data.find((a: any) => a.id === addrId);
  const province = chosen?.province ?? form.province;
  const quote = useQuery({ queryKey: ["quote", slug, ship, applied, province], queryFn: () => post<any>(`/store/${slug}/quote`, { shipping_option_id: ship, coupon_code: applied || undefined, province }), enabled: !!ship, retry: false });
  React.useEffect(() => { if (addrs.data?.data.length && !addrId) setAddrId(addrs.data.data[0].id); }, [addrs.data, addrId]);
  const place = async () => {
    setBusy(true); setErr("");
    try {
      const r = await post<any>(`/store/${slug}/checkout`, { shipping_option_id: ship, payment_method: pay, coupon_code: applied || undefined, notes: notes || undefined, ...(addrId ? { address_id: addrId } : { address: form }) });
      void qc.invalidateQueries({ queryKey: ["cart", slug] });
      navigate(r.requires_payment ? `/s/${slug}/pay/${r.order_id}` : `/account/orders/${r.order_id}?placed=1`);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  if (addrs.isLoading) return <Spinner />;
  return (
    <><h1 className="mb-4 text-2xl font-semibold">Checkout</h1>
      <div className="grid gap-6 lg:grid-cols-3"><div className="space-y-5 lg:col-span-2">
        <Card><CardHeader><CardTitle>Delivery address</CardTitle></CardHeader><CardContent className="space-y-3">
          {addrs.data.data.length > 0 && <Field label="Saved addresses" htmlFor="sa"><Select id="sa" value={addrId} onChange={(e) => setAddrId(e.target.value)}>{addrs.data.data.map((a: any) => <option key={a.id} value={a.id}>{a.recipient} — {a.line1}, {a.city}</option>)}<option value="">Use a new address…</option></Select></Field>}
          {!addrId && <div className="grid gap-3 sm:grid-cols-2">{(["recipient", "phone", "line1", "city", "province"] as const).map((k) => <Field key={k} label={{ recipient: "Recipient name", phone: "Phone", line1: "Street address", city: "City", province: "Province" }[k]} htmlFor={`a-${k}`}><Input id={`a-${k}`} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></Field>)}</div>}
          <p className="text-xs text-muted-foreground">Manage saved addresses under <Link className="underline" to="/account/addresses">My account</Link>.</p></CardContent></Card>
        <Card><CardHeader><CardTitle>Shipping</CardTitle></CardHeader><CardContent className="space-y-2">{store.shipping_options.map((o: any) => <label key={o.id} className="flex cursor-pointer items-center justify-between gap-2 rounded-md border p-3 text-sm"><span className="flex items-center gap-2"><input type="radio" name="ship" checked={ship === o.id} onChange={() => setShip(o.id)} /><span>{o.name}<span className="block text-xs text-muted-foreground">{titleCase(o.kind)}{o.est_days != null ? ` · about ${o.est_days} days` : ""}{o.free_over ? ` · free over ${peso(o.free_over, store.currency)}` : ""}</span></span></span><span>{peso(o.fee, store.currency)}</span></label>)}</CardContent></Card>
        <Card><CardHeader><CardTitle>Payment</CardTitle></CardHeader><CardContent className="space-y-2">{store.payment_methods.map((m: string) => <label key={m} className="flex cursor-pointer items-center gap-2 rounded-md border p-3 text-sm"><input type="radio" name="pay" checked={pay === m} onChange={() => setPay(m)} /><span>{{ cod: "Cash on delivery", gcash: "GCash", maya: "Maya", card: "Credit / debit card", bank_transfer: "Bank transfer" }[m] ?? m}{["gcash", "maya", "card"].includes(m) && <Badge tone="amber" className="ml-2">test mode</Badge>}</span></label>)}
          {pay === "bank_transfer" && store.bank_transfer_instructions && <p className="whitespace-pre-line rounded-md bg-muted p-3 text-sm">{store.bank_transfer_instructions}</p>}
          {["gcash", "maya", "card"].includes(pay) && <p className="text-xs text-muted-foreground">No real money is charged. You will be sent to a test payment screen after placing the order.</p>}</CardContent></Card>
        <Field label="Order notes (optional)" htmlFor="notes"><Input id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      </div>
      <Card className="h-fit"><CardHeader><CardTitle>Order summary</CardTitle></CardHeader><CardContent className="space-y-3 text-sm">
        <div className="flex gap-2"><Input aria-label="Coupon code" placeholder="Coupon code" value={coupon} onChange={(e) => setCoupon(e.target.value)} /><Button variant="outline" onClick={() => setApplied(coupon.trim())}>Apply</Button></div>
        {quote.isError && <p role="alert" className="text-sm text-destructive">{(quote.error as Error).message}</p>}
        {quote.data && <dl className="space-y-1"><div className="flex justify-between"><dt>Subtotal</dt><dd>{peso(quote.data.subtotal, store.currency)}</dd></div>{num(quote.data.discount) > 0 && <div className="flex justify-between text-emerald-700"><dt>Discount ({quote.data.coupon})</dt><dd>-{peso(quote.data.discount, store.currency)}</dd></div>}<div className="flex justify-between"><dt>Shipping</dt><dd>{peso(quote.data.shipping, store.currency)}</dd></div><div className="flex justify-between text-muted-foreground"><dt>{store.tax_name} {store.tax_inclusive ? "(included)" : ""}</dt><dd>{peso(quote.data.tax, store.currency)}</dd></div><div className="flex justify-between border-t pt-2 text-lg font-semibold"><dt>Total</dt><dd>{peso(quote.data.total, store.currency)}</dd></div></dl>}
        {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
        <Button className="w-full" size="lg" loading={busy} disabled={!quote.data || !pay || (!addrId && !form.line1)} onClick={place}>Place order</Button></CardContent></Card></div></>
  );
}

export function PayPage() {
  const { slug } = useStore(); const { orderId = "" } = useParams(); const navigate = useNavigate(); const qc = useQueryClient();
  const o = useQuery({ queryKey: ["my-order", orderId], queryFn: () => get<any>(`/me/orders/${orderId}`) });
  const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState("");
  const run = async (outcome: string) => { setBusy(true); setErr(""); try { await post(`/me/orders/${orderId}/pay`, { outcome }); await qc.invalidateQueries({ queryKey: ["my-order"] }); void qc.invalidateQueries({ queryKey: ["cart"] }); navigate(`/account/orders/${orderId}?${outcome === "success" ? "paid=1" : "failed=1"}`); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  if (o.isLoading) return <Spinner />;
  if (o.isError) return <ErrorBox error={o.error} />;
  const d = o.data;
  return (
    <div className="mx-auto max-w-md"><Card><CardHeader><div className="flex items-center justify-between"><CardTitle>{{ gcash: "GCash", maya: "Maya", card: "Card payment" }[d.payment_method as string] ?? "Payment"}</CardTitle><Badge tone="amber">TEST MODE</Badge></div></CardHeader>
      <CardContent className="space-y-4 text-sm"><p>Order <strong>{d.order_no}</strong> · {d.store}</p><p className="text-2xl font-semibold">{peso(d.grand_total)}</p>
        <p className="rounded-md bg-amber-50 p-3 text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">This is a sandbox screen. No real money moves and no real GCash, Maya or card account is used. Choose an outcome to continue.</p>
        {err && <p role="alert" className="text-destructive">{err}</p>}
        <div className="grid gap-2"><Button size="lg" loading={busy} onClick={() => run("success")} disabled={d.payment_status === "paid"}>Simulate successful payment</Button><Button variant="outline" onClick={() => run("fail")} disabled={busy || d.payment_status === "paid"}>Simulate failed payment</Button><Button variant="ghost" asChild><Link to={`/account/orders/${orderId}`}>Pay later</Link></Button></div></CardContent></Card><p className="mt-3 text-center text-xs text-muted-foreground"><Link to={`/s/${slug}`} className="underline">Back to store</Link></p></div>
  );
}
void del;
