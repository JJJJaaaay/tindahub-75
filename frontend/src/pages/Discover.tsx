import * as React from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, BadgeCheck, Compass, Inbox, Search, SlidersHorizontal, Store as StoreIcon, X } from "lucide-react";
import { get, qs, post } from "@/lib/api";
import { useAuth, homeFor } from "@/store/auth";
import { Badge, Button, Card, CardContent, EmptyState, ErrorBox, Input, Pagination, SafeImage, Select, Spinner } from "@/components/ui";
import { peso, titleCase } from "@/lib/utils";
import { useDebounced } from "@/components/ListPage";

function PublicHeader({ store }: { store?: any }) {
  const me = useAuth((s) => s.me);
  const setMe = useAuth((s) => s.setMe);
  const qc = useQueryClient();
  const navigate = useNavigate();
  return (
    <header className="sticky top-0 z-30 border-b border-border/60 bg-card/90 backdrop-blur-md">
      <div className="container flex h-16 items-center justify-between gap-3">
        <Link to={store ? `/s/${store.slug}` : "/discover"} className="flex min-w-0 items-center gap-2 font-semibold">
          <SafeImage src={store?.logo_url} alt="" className="h-9 w-9 rounded-lg object-cover" fallback={<span className="grid h-9 w-9 place-items-center rounded-lg bg-primary text-primary-foreground"><StoreIcon className="h-5 w-5" aria-hidden /></span>} />
          <span className="truncate">{store ? store.name : <>Tinda<span className="text-primary">HUB</span></>}</span>
          {!store && <span className="hidden text-sm font-normal text-muted-foreground sm:inline">Discover</span>}
        </Link>
        <nav className="flex items-center gap-1 text-sm sm:gap-3">
          <Link className="rounded-md px-2 py-1.5 text-muted-foreground transition hover:bg-muted hover:text-foreground" to="/discover">Discover</Link>
          <Link className="rounded-md px-2 py-1.5 text-muted-foreground transition hover:bg-muted hover:text-foreground" to="/">Home</Link>
          {me ? <>
            <Button asChild variant="ghost" size="sm"><Link to={homeFor(me)}>My account</Link></Button>
            <Button variant="outline" size="sm" onClick={async () => { await post("/auth/logout").catch(() => null); setMe(null); qc.clear(); navigate("/"); }}>Log out</Button>
          </> : <Button size="sm" asChild><Link to={`/login?next=${encodeURIComponent(window.location.pathname)}`}>Log in</Link></Button>}
        </nav>
      </div>
    </header>
  );
}

function ProductCard({ p }: { p: any }) {
  return (
    <Link to={`/discover/${p.store_slug}/${p.slug}`} className="group block h-full overflow-hidden rounded-xl border bg-card shadow-sm transition duration-200 hover:-translate-y-1 hover:shadow-lg">
      <div className="aspect-square overflow-hidden bg-muted">
        <SafeImage src={p.image} alt={p.name} className="h-full w-full object-cover transition duration-300 group-hover:scale-105" fallback={<div className="flex h-full items-center justify-center bg-gradient-to-br from-accent to-muted text-muted-foreground"><StoreIcon className="h-9 w-9" aria-hidden /></div>} />
      </div>
      <div className="space-y-1.5 p-3.5">
        <p className="flex items-center gap-1 truncate text-xs text-muted-foreground"><BadgeCheck className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />{p.store_name}</p>
        <p className="line-clamp-2 min-h-[2.5rem] text-sm font-medium leading-snug">{p.name}</p>
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-sm font-semibold text-primary">{p.min_price === p.max_price ? peso(p.min_price) : `From ${peso(p.min_price)}`}</span>
          {p.category_name && <Badge tone="gray">{p.category_name}</Badge>}
        </div>
        <p className={`text-[11px] font-medium ${p.in_stock ? "text-emerald-700 dark:text-emerald-300" : "text-destructive"}`}>{p.in_stock ? "In stock" : "Out of stock"}</p>
      </div>
    </Link>
  );
}

export function Discover() {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = React.useState(params.get("q") ?? "");
  const dq = useDebounced(q);
  const category = params.get("category") ?? "";
  const store = params.get("store") ?? "";
  const min = params.get("min_price") ?? "";
  const max = params.get("max_price") ?? "";
  const sort = params.get("sort") ?? "newest";
  const page = Number(params.get("page") ?? 1);
  const set = (k: string, v: string) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); if (k !== "page") n.delete("page"); setParams(n); };
  const products = useQuery({
    queryKey: ["discover", dq, category, store, min, max, sort, page],
    queryFn: () => get<any>("/discover" + qs({ q: dq, category, store, min_price: min, max_price: max, sort, page, per_page: 12 })),
    placeholderData: (p) => p,
  });
  const categories = useQuery({ queryKey: ["discover-categories", store], queryFn: () => get<any>("/discover/categories" + qs({ store })) });
  const items: any[] = products.data?.data ?? [];
  const hasFilters = !!(dq || category || store || min || max);
  const stores = React.useMemo(() => {
    const m = new Map<string, { slug: string; name: string; logo?: string; count: number }>();
    for (const p of items) {
      const e = m.get(p.store_slug) ?? { slug: p.store_slug, name: p.store_name, logo: p.store_logo, count: 0 };
      e.count++; m.set(p.store_slug, e);
    }
    return [...m.values()].sort((a, b) => b.count - a.count);
  }, [items]);

  return (
    <div className="min-h-screen bg-background">
      <PublicHeader />
      <section className="border-b bg-gradient-to-b from-accent/60 to-background">
        <div className="container py-10 sm:py-14">
          <p className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-primary"><Compass className="h-4 w-4" />Marketplace discovery</p>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Find products from verified stores</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">Browse published products across approved, active storefronts. Only public store and product information is shown.</p>
          <div className="relative mt-6 max-w-2xl">
            <Search className="absolute left-4 top-3.5 h-5 w-5 text-muted-foreground" aria-hidden />
            <Input className="h-12 rounded-xl pl-12 pr-10 text-base shadow-sm" aria-label="Search products" placeholder="Search products, e.g. phone case…" value={q} onChange={(e) => setQ(e.target.value)} />
            {q && <button aria-label="Clear search" onClick={() => setQ("")} className="absolute right-3 top-3.5 rounded p-1 text-muted-foreground hover:bg-muted"><X className="h-5 w-5" /></button>}
          </div>
        </div>
      </section>

      <main className="container py-8">
        <div className="grid gap-6 lg:grid-cols-[240px_1fr]">
          {/* Filters */}
          <aside className="space-y-4" aria-label="Filters">
            <Card>
              <CardContent className="space-y-4 p-4">
                <p className="flex items-center gap-2 text-sm font-semibold"><SlidersHorizontal className="h-4 w-4 text-primary" />Filters</p>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground" htmlFor="discover-category">Category</label>
                  <Select id="discover-category" aria-label="Category" value={category} onChange={(e) => set("category", e.target.value)}>
                    <option value="">All categories</option>
                    {(categories.data?.data ?? []).map((c: any) => <option key={c.slug} value={c.slug}>{c.name} ({c.store_count})</option>)}
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground" htmlFor="discover-store">Store link</label>
                  <Input id="discover-store" aria-label="Store link" placeholder="e.g. party-needs" value={store} onChange={(e) => set("store", e.target.value.toLowerCase().trim())} />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Price range (₱)</label>
                  <div className="flex gap-2"><Input aria-label="Minimum price" type="number" min={0} placeholder="Min" value={min} onChange={(e) => set("min_price", e.target.value)} /><Input aria-label="Maximum price" type="number" min={0} placeholder="Max" value={max} onChange={(e) => set("max_price", e.target.value)} /></div>
                </div>
                {hasFilters && <Button variant="outline" size="sm" className="w-full" onClick={() => { setParams({}); setQ(""); }}>Clear all</Button>}
              </CardContent>
            </Card>
            {!!stores.length && <Card>
              <CardContent className="p-4">
                <p className="mb-3 text-sm font-semibold">Stores in these results</p>
                <ul className="space-y-2">
                  {stores.map((s) => <li key={s.slug}><Link to={`/discover?store=${s.slug}`} className="flex items-center gap-2 rounded-md p-1.5 text-sm transition hover:bg-muted"><span className="grid h-7 w-7 place-items-center overflow-hidden rounded-md bg-muted"><SafeImage src={s.logo} alt="" className="h-full w-full object-cover" fallback={<StoreIcon className="h-4 w-4 text-muted-foreground" />} /></span><span className="min-w-0 flex-1 truncate">{s.name}</span><span className="text-xs text-muted-foreground">{s.count}</span></Link></li>)}
                </ul>
              </CardContent>
            </Card>}
          </aside>

          <div className="min-w-0">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">{hasFilters ? "Search results" : "All products"}</h2>
                <p className="text-sm text-muted-foreground">{products.data?.total ?? 0} {products.data?.total === 1 ? "product" : "products"} found</p>
              </div>
              <div className="flex items-center gap-2"><label className="text-xs text-muted-foreground" htmlFor="discover-sort">Sort by</label><Select id="discover-sort" aria-label="Sort" className="w-44" value={sort} onChange={(e) => set("sort", e.target.value)}><option value="newest">Newest</option><option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option><option value="name">Name</option></Select></div>
            </div>
            {!!(categories.data?.data ?? []).length && <div className="mb-4 flex flex-wrap gap-2">
              <button onClick={() => set("category", "")} className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${!category ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}>All</button>
              {(categories.data?.data ?? []).map((c: any) => <button key={c.slug} onClick={() => set("category", c.slug)} className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${category === c.slug ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}>{c.name}</button>)}
            </div>}
            {products.isLoading ? <Spinner /> : products.isError ? <ErrorBox error={products.error} retry={() => void products.refetch()} /> : !items.length ? (
              <Card className="border-dashed"><EmptyState title="No products found" hint={hasFilters ? "Try a different search, category or price range." : "No verified storefront has published products yet. Check back soon."} action={<div className="flex gap-2"><Button variant="outline" size="sm" onClick={() => { setParams({}); setQ(""); }}>Clear filters</Button><Button asChild size="sm"><Link to="/register?as=merchant">Start selling <ArrowRight className="h-4 w-4" /></Link></Button></div>} /></Card>
            ) : (
              <>
                <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">{items.map((p) => <li key={p.id}><ProductCard p={p} /></li>)}</ul>
                <Card className="mt-6"><Pagination page={products.data.page} perPage={products.data.per_page} total={products.data.total} onPage={(n) => set("page", String(n))} /></Card>
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

export function DiscoverProduct() {
  const { slug = "", pslug = "" } = useParams();
  const q = useQuery({ queryKey: ["discover-product", slug, pslug], queryFn: () => get<any>(`/discover/${slug}/${pslug}`), retry: false });
  const [image, setImage] = React.useState(0);
  const [variant, setVariant] = React.useState("");
  if (q.isLoading) return <><PublicHeader /><Spinner /></>;
  if (q.isError) return <><PublicHeader /><main className="container py-10"><Card className="border-dashed"><EmptyState title="Product not available" hint="This storefront may be unpublished, unverified or no longer active." action={<Button asChild><Link to="/discover">Back to discovery</Link></Button>} /></Card></main></>;
  const p = q.data;
  const v = (p.variants ?? []).find((x: any) => x.id === (variant || p.variants[0]?.id));
  const images: string[] = p.images ?? [];
  return (
    <div className="min-h-screen bg-background">
      <PublicHeader store={p.store} />
      <main className="container py-6">
        <Button asChild variant="ghost" size="sm" className="mb-4"><Link to="/discover"><ArrowLeft className="h-4 w-4" />All products</Link></Button>
        <div className="grid gap-8 lg:grid-cols-2">
          <div>
            <div className="aspect-square overflow-hidden rounded-2xl border bg-muted shadow-sm"><SafeImage src={images[image] ?? v?.image_url} alt={p.name} className="h-full w-full object-cover" fallback={<div className="flex h-full items-center justify-center bg-gradient-to-br from-accent to-muted text-muted-foreground"><Inbox className="h-12 w-12" /></div>} /></div>
            {images.length > 1 && <div className="mt-3 flex flex-wrap gap-2">{images.map((u: string, i: number) => <button key={u} aria-label={`Image ${i + 1}`} onClick={() => setImage(i)} className={`h-16 w-16 overflow-hidden rounded-lg border transition ${i === image ? "ring-2 ring-ring" : "hover:border-primary"}`}><SafeImage src={u} alt="" className="h-full w-full object-cover" fallback={<span className="grid h-full w-full place-items-center bg-muted text-muted-foreground"><Inbox className="h-5 w-5" /></span>} /></button>)}</div>}
          </div>
          <div className="space-y-5">
            <div className="flex items-center gap-2 text-sm"><BadgeCheck className="h-4 w-4 text-primary" aria-hidden /><Link className="font-medium text-primary hover:underline" to={`/discover?store=${p.store.slug}`}>{p.store.name}</Link>{p.store.tagline && <span className="text-muted-foreground">· {p.store.tagline}</span>}</div>
            <div>
              {p.category && <Badge tone="gray">{p.category.name}</Badge>}
              <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">{p.name}</h1>
              <p className="mt-2 text-3xl font-semibold text-primary">{v ? peso(v.price) : ""}</p>
            </div>
            {!!(p.variants ?? []).length && <div className="space-y-1.5"><label className="text-sm font-medium" htmlFor="discover-variant">Available options</label><Select id="discover-variant" value={v?.id} onChange={(e) => setVariant(e.target.value)}>{p.variants.map((x: any) => <option key={x.id} value={x.id}>{x.name ?? x.sku} — {peso(x.price)}{x.in_stock ? "" : " (out of stock)"}</option>)}</Select></div>}
            {v && <p className={`text-sm font-medium ${v.in_stock ? "text-emerald-700 dark:text-emerald-300" : "text-destructive"}`}>{v.in_stock ? "In stock" : "Out of stock"}</p>}
            <div className="flex flex-wrap gap-2"><Button asChild size="lg"><Link to={`/s/${p.store.slug}/p/${p.slug}`}>View in store <ArrowRight className="h-4 w-4" /></Link></Button><Button asChild size="lg" variant="outline"><Link to="/discover">Keep browsing</Link></Button></div>
            {p.description && <div className="border-t pt-4"><h2 className="mb-1 text-sm font-semibold">Description</h2><p className="whitespace-pre-line text-sm text-muted-foreground">{p.description}</p></div>}
            {!!p.attributes && Object.keys(p.attributes).length > 0 && <div className="border-t pt-4"><h2 className="mb-2 text-sm font-semibold">Details</h2><dl className="grid grid-cols-2 gap-2 text-sm">{Object.entries(p.attributes).map(([k, val]) => <React.Fragment key={k}><dt className="text-muted-foreground">{titleCase(k)}</dt><dd className="font-medium">{String(val)}</dd></React.Fragment>)}</dl></div>}
          </div>
        </div>
      </main>
    </div>
  );
}
