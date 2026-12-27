import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight, ArrowUpRight, BadgeCheck, BarChart3, Boxes, Check, ClipboardCheck, CreditCard,
  FileCheck2, Lock, Menu, Package, PackageCheck, Search, ShieldCheck, ShoppingBag, Store,
  Truck, X, type LucideIcon,
} from "lucide-react";
import { useAuth, homeFor } from "@/store/auth";
import { SafeImage, Spinner } from "@/components/ui";
import { get, post } from "@/lib/api";
import { peso } from "@/lib/utils";
import "@/styles/landing.css";

/* -------------------------------------------------------------------------- */
/* Lightweight motion primitives (IntersectionObserver + CSS, no new deps)     */
/* -------------------------------------------------------------------------- */
function useScrolled(threshold = 24) {
  const [scrolled, setScrolled] = React.useState(false);
  React.useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > threshold);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [threshold]);
  return scrolled;
}

function Reveal({ children, delay = 0, className = "" }: { children: React.ReactNode; delay?: number; className?: string }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [visible, setVisible] = React.useState(false);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const ob = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setVisible(true); ob.disconnect(); } }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
    ob.observe(el);
    return () => ob.disconnect();
  }, []);
  return <div ref={ref} className={`th-reveal ${className}`} data-visible={visible} style={{ ["--rdelay" as any]: `${delay}ms` }}>{children}</div>;
}

function Eyebrow({ children }: { children: React.ReactNode }) {
  return <span className="th-eyebrow"><span className="th-eyebrow-dot" aria-hidden />{children}</span>;
}

/* -------------------------------------------------------------------------- */
/* Navigation                                                                  */
/* -------------------------------------------------------------------------- */
function Brand() {
  return (
    <Link to="/" className="th-brand" aria-label="TindaHUB home">
      <span className="th-brand-mark" aria-hidden><Store className="h-[18px] w-[18px]" /></span>
      <span>Tinda<span className="th-accent-text">HUB</span></span>
    </Link>
  );
}

function SiteHeader() {
  const scrolled = useScrolled();
  const [menu, setMenu] = React.useState(false);
  const me = useAuth((s) => s.me);
  const setMe = useAuth((s) => s.setMe);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const logout = async () => {
    await post("/auth/logout").catch(() => null);
    setMe(null); qc.clear(); setMenu(false); navigate("/");
  };
  const navLinks = [
    { to: "/discover", label: "Discover" },
    { to: "/register?as=merchant", label: "Start selling" },
    { to: "/register?as=supplier", label: "Become a supplier" },
    { to: "/security", label: "Security" },
  ];
  return (
    <header className="th-nav" data-scrolled={scrolled}>
      <div className="th-container th-nav-inner">
        <Brand />
        <nav className="th-nav-links" aria-label="Main navigation">
          {navLinks.map((l) => <Link key={l.to} to={l.to} className="th-nav-link">{l.label}</Link>)}
        </nav>
        <div className="th-nav-actions">
          {me ? (
            <>
              <Link to={homeFor(me)} className="th-btn th-btn-ghost th-btn-sm">{me.user.role === "customer" ? "My account" : "Open dashboard"}</Link>
              <button type="button" className="th-btn th-btn-quiet th-btn-sm" onClick={logout}>Log out</button>
            </>
          ) : (
            <>
              <Link to="/login" className="th-btn th-btn-quiet th-btn-sm">Log in</Link>
              <Link to="/register" className="th-btn th-btn-primary th-btn-sm">Get started <ArrowRight className="h-3.5 w-3.5 th-btn-arrow" aria-hidden /></Link>
            </>
          )}
          <button type="button" className="th-menu-btn" aria-label={menu ? "Close menu" : "Open menu"} aria-expanded={menu} onClick={() => setMenu((v) => !v)}>
            {menu ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>
      {menu && (
        <nav className="th-mobile-panel" aria-label="Mobile navigation">
          {navLinks.map((l) => <Link key={l.to} to={l.to} className="th-nav-link" onClick={() => setMenu(false)}>{l.label}</Link>)}
          {me ? (
            <>
              <Link to={homeFor(me)} className="th-nav-link" onClick={() => setMenu(false)}>{me.user.role === "customer" ? "My account" : "Open dashboard"}</Link>
              <button type="button" className="th-nav-link" style={{ textAlign: "left", background: "none", border: 0, cursor: "pointer" }} onClick={() => void logout()}>Log out</button>
            </>
          ) : (
            <>
              <Link to="/login" className="th-nav-link" onClick={() => setMenu(false)}>Log in</Link>
              <Link to="/register" className="th-btn th-btn-primary" style={{ marginTop: "0.5rem" }} onClick={() => setMenu(false)}>Get started <ArrowRight className="h-4 w-4 th-btn-arrow" aria-hidden /></Link>
            </>
          )}
        </nav>
      )}
    </header>
  );
}

/* -------------------------------------------------------------------------- */
/* Signature hero ecosystem visualization                                      */
/* -------------------------------------------------------------------------- */
interface EcoNode { id: string; label: string; sub: string; icon: LucideIcon; title: string; detail: string; tag: string; to: string }
const ECO_NODES: EcoNode[] = [
  { id: "customer", label: "Customer", sub: "Shops", icon: ShoppingBag, title: "Customers discover and order", detail: "Shoppers browse published products across verified storefronts, choose variants and place orders with real prices and availability.", tag: "Storefront & orders", to: "/discover" },
  { id: "merchant", label: "Merchant", sub: "Operates", icon: Store, title: "Merchants run the business", detail: "Each business keeps its own catalogue, pricing, customers, payments and reports — isolated from every other tenant.", tag: "Multi-tenant operations", to: "/register?as=merchant" },
  { id: "supplier", label: "Supplier", sub: "Sources", icon: Package, title: "Suppliers fulfil the catalogue", detail: "Verified suppliers maintain their product catalogue and stock, and receive purchase orders generated from merchant sales.", tag: "Supplier network", to: "/register?as=supplier" },
  { id: "fulfilment", label: "Fulfilment", sub: "Coordinates", icon: ClipboardCheck, title: "Orders and purchase orders stay connected", detail: "Merchant customer orders and supplier purchase orders are tracked separately but linked through picking, shipments and returns.", tag: "Purchasing & WMS", to: "/discover" },
  { id: "delivery", label: "Delivery", sub: "Tracks", icon: Truck, title: "Delivery updates you control", detail: "Suppliers and merchants record tracking numbers and shipment events; customers see real status updates, never simulated courier data.", tag: "Shipment tracking", to: "/discover" },
];

function EcosystemVisual() {
  const [active, setActive] = React.useState(0);
  const node = ECO_NODES[active];
  return (
    <div className="th-eco" aria-label="How orders move through the TindaHUB ecosystem">
      <div className="th-eco-head">
        <span className="th-eco-live"><i aria-hidden />Connected commerce ecosystem</span>
        <span className="th-body" style={{ fontSize: "0.76rem" }}>Select a stage to see how it works</span>
      </div>
      <div className="th-eco-stage">
        <svg className="th-eco-svg" viewBox="0 0 1000 120" preserveAspectRatio="none" aria-hidden="true">
          <path className="th-flow-glow" d="M 100 60 C 160 24, 240 24, 300 60 S 440 96, 500 60 S 640 24, 700 60 S 840 96, 900 60" />
          <path className="th-flow-base" d="M 100 60 C 160 24, 240 24, 300 60 S 440 96, 500 60 S 640 24, 700 60 S 840 96, 900 60" />
          <path className="th-flow-line" d="M 100 60 C 160 24, 240 24, 300 60 S 440 96, 500 60 S 640 24, 700 60 S 840 96, 900 60" />
        </svg>
        <div className="th-eco-nodes" role="group" aria-label="Order flow stages">
          {ECO_NODES.map((n, i) => (
            <button key={n.id} type="button" className="th-node" aria-pressed={active === i} onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onClick={() => setActive(i)}>
              <span className="th-node-icon"><n.icon className="h-5 w-5" aria-hidden /><span className="th-node-step">{i + 1}</span></span>
              <span style={{ textAlign: "center" }}>
                <span className="th-node-label" style={{ display: "block" }}>{n.label}</span>
                <span className="th-node-sub">{n.sub}</span>
              </span>
              <ArrowRight className="h-4 w-4 th-node-mobile-arrow" aria-hidden />
            </button>
          ))}
        </div>
      </div>
      <div className="th-eco-detail" aria-live="polite">
        <div><span className="th-eco-tag">{node.tag}</span><h3>{node.title}</h3><p>{node.detail}</p></div>
        <Link to={node.to} className="th-btn th-btn-ghost th-btn-sm">Explore <ArrowUpRight className="h-3.5 w-3.5" aria-hidden /></Link>
      </div>
    </div>
  );
}

function Hero() {
  const navigate = useNavigate();
  const [slug, setSlug] = React.useState("");
  const words = ["Run", "your", "dropshipping", "business", "in", "one", "place."];
  return (
    <section className="th-hero" aria-labelledby="hero-heading">
      <div className="th-ambient" aria-hidden="true">
        <div className="th-ambient-grid" />
        <div className="th-ambient-orb a" />
        <div className="th-ambient-orb b" />
      </div>
      <div className="th-container">
        <div className="th-hero-copy">
          <div className="th-hero-sub"><span className="th-eyebrow" style={{ padding: "0.45rem 0.9rem", borderRadius: 999, border: "1px solid var(--h-line)", background: "rgba(13,24,37,0.75)" }}><span className="th-eyebrow-dot" aria-hidden />Built for Philippine dropshipping</span></div>
          <h1 id="hero-heading" className="th-h1" style={{ margin: "1.7rem 0 0" }}>
            {words.map((w, i) => (
              <React.Fragment key={i}>
                <span className="th-word" style={{ ["--delay" as any]: `${120 + i * 75}ms`, color: i >= 5 ? "var(--h-teal)" : undefined }}>{w}</span>{" "}
                {i === 3 && <br />}
              </React.Fragment>
            ))}
          </h1>
          <p className="th-lead th-hero-sub" style={{ maxWidth: 680, margin: "1.5rem auto 0" }}>
            Products, suppliers, orders, stock, payments and profit — with each business keeping its own private data on one shared platform.
          </p>
          <div className="th-hero-cta" style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "0.75rem", marginTop: "2rem" }}>
            <Link to="/discover" className="th-btn th-btn-primary">Discover products <ArrowRight className="h-4 w-4 th-btn-arrow" aria-hidden /></Link>
            <Link to="/register?as=merchant" className="th-btn th-btn-ghost">Start selling</Link>
            <Link to="/register?as=supplier" className="th-btn th-btn-quiet">Become a supplier</Link>
          </div>
          <form className="th-store-form th-hero-form" style={{ marginTop: "2.25rem" }} onSubmit={(e) => { e.preventDefault(); if (slug.trim()) navigate(`/s/${slug.trim().toLowerCase()}`); }}>
            <Search className="h-4 w-4" style={{ margin: "0.75rem 0 0 0.7rem", color: "var(--h-dim)", flex: "none" }} aria-hidden />
            <input aria-label="Store link" placeholder="Shopping? Enter a store link" value={slug} onChange={(e) => setSlug(e.target.value)} />
            <button type="submit">Visit store</button>
          </form>
        </div>
        <EcosystemVisual />
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Live product discovery                                                      */
/* -------------------------------------------------------------------------- */
function ProductImage({ p }: { p: any }) {
  const monogram = (p.store_name || "T").trim().charAt(0).toUpperCase();
  return (
    <div className="th-card-media">
      <SafeImage src={p.image} alt={p.name} fallback={<div className="th-empty-image"><span className="th-empty-monogram" aria-hidden>{monogram}</span></div>} />
    </div>
  );
}

function ProductCard({ p, large = false }: { p: any; large?: boolean }) {
  return (
    <Link to={`/discover/${p.store_slug}/${p.slug}`} className="th-card" style={large ? { display: "grid", gridTemplateColumns: "1fr" } : undefined}>
      <ProductImage p={p} />
      <div className="th-card-body">
        <p className="th-card-store"><BadgeCheck className="h-3.5 w-3.5 th-accent-text" aria-hidden />{p.store_name}</p>
        <p className="th-card-name" style={large ? { fontSize: "1.3rem", minHeight: 0 } : undefined}>{p.name}</p>
        <div className="th-card-meta">
          <span className="th-price">{p.min_price === p.max_price ? peso(p.min_price) : `From ${peso(p.min_price)}`}</span>
          <span style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
            {p.category_name && <span className="th-pill">{p.category_name}</span>}
            <span className={`th-pill ${p.in_stock ? "in" : "out"}`}>{p.in_stock ? "In stock" : "Unavailable"}</span>
          </span>
        </div>
        <span className="th-card-cta">View product <ArrowUpRight className="h-3.5 w-3.5" aria-hidden /></span>
      </div>
    </Link>
  );
}

function FeaturedProducts() {
  const live = useQuery({ queryKey: ["landing-featured"], queryFn: () => get<any>("/discover?per_page=8&sort=newest"), retry: false });
  const items: any[] = live.data?.data ?? [];
  return (
    <section id="discover" className="th-section" aria-labelledby="featured-heading">
      <div className="th-ambient" aria-hidden="true"><div className="th-ambient-orb a" style={{ opacity: 0.15, top: 40 }} /></div>
      <div className="th-container">
        <Reveal>
          <div className="th-section-head" style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: "1rem", maxWidth: "none" }}>
            <div>
              <Eyebrow>Live marketplace</Eyebrow>
              <h2 id="featured-heading" className="th-h2">Products you can discover today</h2>
              <p className="th-lead" style={{ marginTop: "0.7rem", maxWidth: 620 }}>Published by approved merchants with active storefronts. Real catalogue data, real prices, real availability.</p>
            </div>
            <Link to="/discover" className="th-btn th-btn-ghost th-btn-sm">Browse all products <ArrowRight className="h-3.5 w-3.5 th-btn-arrow" aria-hidden /></Link>
          </div>
        </Reveal>
        {live.isLoading ? <Spinner label="Loading live products" /> : !items.length ? (
          <Reveal>
            <div className="th-empty-discover">
              <Eyebrow>Waiting for verified storefronts</Eyebrow>
              <h3 className="th-h3" style={{ fontSize: "1.2rem" }}>Products from verified stores will appear here</h3>
              <p className="th-body" style={{ maxWidth: 520, margin: "0 auto" }}>Approved merchants with an active subscription and a published storefront can list their catalogue for shoppers to discover.</p>
              <div style={{ display: "flex", justifyContent: "center", gap: "0.6rem", flexWrap: "wrap", marginTop: "0.5rem" }}>
                <Link to="/register?as=merchant" className="th-btn th-btn-primary th-btn-sm">Start selling <ArrowRight className="h-3.5 w-3.5 th-btn-arrow" aria-hidden /></Link>
                <Link to="/discover" className="th-btn th-btn-ghost th-btn-sm">Open discovery</Link>
              </div>
            </div>
          </Reveal>
        ) : items.length === 1 ? (
          <Reveal>
            <div className="th-featured-single">
              <ProductCard p={items[0]} large />
              <div className="th-featured-aside">
                <Eyebrow>Verified storefront</Eyebrow>
                <h3 className="th-h2" style={{ fontSize: "clamp(1.5rem, 2.5vw, 2rem)" }}>One connected catalogue, many independent businesses.</h3>
                <p className="th-body">Every store on TindaHUB is verified before publishing. You see the store name, category, price and stock status — never private business or supplier costs.</p>
                <div style={{ display: "grid", gap: "0.6rem", borderTop: "1px solid var(--h-line)", paddingTop: "1rem" }}>
                  {[["Identity + DTI/SEC verified", BadgeCheck], ["Active subscription & published store", Store], ["No private data exposed", Lock]].map(([label, Icon]: any) => (
                    <div key={String(label)} style={{ display: "flex", alignItems: "center", gap: "0.6rem", fontSize: "0.84rem", color: "var(--h-muted)" }}>
                      <Icon className="h-4 w-4 th-accent-text" aria-hidden />{label}
                    </div>
                  ))}
                </div>
                <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
                  <Link to={`/discover/${items[0].store_slug}/${items[0].slug}`} className="th-btn th-btn-primary th-btn-sm">View product <ArrowRight className="h-3.5 w-3.5 th-btn-arrow" aria-hidden /></Link>
                  <Link to={`/discover?store=${items[0].store_slug}`} className="th-btn th-btn-ghost th-btn-sm">Visit {items[0].store_name}</Link>
                </div>
              </div>
            </div>
          </Reveal>
        ) : (
          <Reveal>
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }} className="th-product-grid">
              {items.map((p) => <li key={p.id}><ProductCard p={p} /></li>)}
            </ul>
          </Reveal>
        )}
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Interactive storytelling — How it works                                     */
/* -------------------------------------------------------------------------- */
const STORY = [
  { num: "STEP 01", title: "Set up your business", text: "Register online, declare your dropshipping business and submit identity plus DTI/SEC registration. No physical-store permit is required.", to: "/register?as=merchant", cta: "Create account", visual: "setup" },
  { num: "STEP 02", title: "Discover and list products", text: "Browse published products across verified storefronts, or publish your own catalogue with variants, pricing and stock.", to: "/discover", cta: "Explore discovery", visual: "catalogue" },
  { num: "STEP 03", title: "Sell and fulfil", text: "Customers place orders in your store. You purchase from suppliers, record shipments and track every step through delivery.", to: "/register?as=supplier", cta: "Join as supplier", visual: "fulfil" },
];

function StepVisual({ kind }: { kind: string }) {
  if (kind === "setup") return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.65rem" }}>
      {[FileCheck2, BadgeCheck, ShieldCheck].map((Icon, i) => (
        <div key={i} style={{ width: 64, height: 64, borderRadius: 12, border: "1px solid var(--h-line-strong)", background: "rgba(45,212,191,0.08)", display: "grid", placeItems: "center", color: "var(--h-teal)" }}>
          <Icon className="h-6 w-6" aria-hidden />
        </div>
      ))}
      <ArrowRight className="h-4 w-4 th-accent-text" aria-hidden />
    </div>
  );
  if (kind === "catalogue") return (
    <div style={{ display: "flex", gap: "0.6rem", width: "100%", alignItems: "center" }}>
      {[0, 1, 2].map((i) => <div key={i} style={{ flex: 1, height: 72, borderRadius: 10, border: "1px solid var(--h-line)", background: "linear-gradient(145deg, var(--h-surface-2), var(--h-surface))", padding: "0.6rem", display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
        <div style={{ height: 6, width: "60%", borderRadius: 4, background: "rgba(45,212,191,0.45)" }} />
        <div style={{ height: 6, width: "85%", borderRadius: 4, background: "rgba(148,194,205,0.18)" }} />
        <div style={{ height: 6, width: "40%", borderRadius: 4, background: "rgba(52,211,153,0.4)" }} />
      </div>)}
    </div>
  );
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", width: "100%" }}>
      {["Order", "PO", "Ship", "Deliver"].map((s, i) => (
        <React.Fragment key={s}>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "0.35rem" }}>
            <span style={{ width: 28, height: 28, borderRadius: 999, display: "grid", placeItems: "center", border: "1px solid var(--h-line-strong)", background: "rgba(45,212,191,0.1)", color: "var(--h-teal)", fontSize: "0.7rem", fontWeight: 700 }}>{i + 1}</span>
            <span style={{ fontSize: "0.64rem", color: "var(--h-dim)" }}>{s}</span>
          </div>
          {i < 3 && <div style={{ flex: 1, height: 1, background: "var(--h-line-strong)" }} />}
        </React.Fragment>
      ))}
    </div>
  );
}

function StorySection() {
  const [active, setActive] = React.useState(0);
  return (
    <section className="th-section" aria-labelledby="how-heading" style={{ borderTop: "1px solid var(--h-line)", borderBottom: "1px solid var(--h-line)", background: "linear-gradient(180deg, rgba(13,24,37,0.55), rgba(6,12,20,0.2))" }}>
      <div className="th-container">
        <Reveal>
          <div className="th-section-head center">
            <Eyebrow>How it works</Eyebrow>
            <h2 id="how-heading" className="th-h2">From setup to sale, connected end to end</h2>
            <p className="th-lead">A clear path from an approved online business to fulfilled customer orders.</p>
          </div>
        </Reveal>
        <div className="th-story">
          {STORY.map((s, i) => (
            <Reveal key={s.num} delay={i * 120}>
              <article className="th-step" data-active={active === i} onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)}>
                <div className="th-step-rail" aria-hidden><div className="th-step-fill" /></div>
                <span className="th-step-num">{s.num}</span>
                <div className="th-step-visual" aria-hidden><StepVisual kind={s.visual} /></div>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
                <div className="th-step-links"><Link to={s.to} className="th-btn th-btn-ghost th-btn-sm">{s.cta} <ArrowRight className="h-3.5 w-3.5 th-btn-arrow" aria-hidden /></Link></div>
              </article>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Why TindaHUB — distinct visual metaphors                                    */
/* -------------------------------------------------------------------------- */
function WhyVisual({ kind }: { kind: string }) {
  if (kind === "orders") return (
    <div style={{ display: "grid", gap: "0.5rem", height: "100%" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "0.5rem 0.65rem", borderRadius: 8, border: "1px solid var(--h-line)", background: "rgba(255,255,255,0.025)" }}>
        <span style={{ fontSize: "0.68rem", color: "var(--h-muted)" }}>Customer order</span><span style={{ fontSize: "0.68rem", color: "var(--h-teal)" }}>Created</span>
      </div>
      <div style={{ display: "flex", justifyContent: "center", color: "var(--h-teal)" }}><ArrowRight className="h-4 w-4 rotate-90" aria-hidden /></div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "0.5rem 0.65rem", borderRadius: 8, border: "1px solid var(--h-line-strong)", background: "rgba(45,212,191,0.08)" }}>
        <span style={{ fontSize: "0.68rem", color: "var(--h-text)" }}>Supplier purchase order</span><span style={{ fontSize: "0.68rem", color: "var(--h-emerald)" }}>Linked</span>
      </div>
    </div>
  );
  if (kind === "tracking") return (
    <div style={{ display: "grid", gap: "0.45rem", height: "100%", justifyContent: "center" }}>
      {["Confirmed", "Shipped", "Delivered"].map((s, i) => (
        <div key={s} style={{ display: "flex", gap: "0.6rem", alignItems: "center" }}>
          <span style={{ width: 18, height: 18, borderRadius: 999, display: "grid", placeItems: "center", background: i < 2 ? "rgba(45,212,191,0.16)" : "transparent", border: "1px solid var(--h-line-strong)", color: "var(--h-teal)" }}><Check className="h-3 w-3" aria-hidden /></span>
          <span style={{ fontSize: "0.7rem", color: i === 2 ? "var(--h-dim)" : "var(--h-text)" }}>{s}</span>
          <span style={{ flex: 1, height: 1, background: "var(--h-line)" }} />
        </div>
      ))}
    </div>
  );
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "0.45rem", height: "100%" }}>
      {["Business A", "Business B", "Business C"].map((name, i) => (
        <div key={name} style={{ borderRadius: 9, border: "1px solid var(--h-line)", background: "rgba(255,255,255,0.025)", padding: "0.6rem 0.5rem", display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
          <Lock className="h-4 w-4 th-accent-text" aria-hidden />
          <span style={{ fontSize: "0.62rem", color: "var(--h-muted)" }}>{name}</span>
          <div style={{ display: "flex", gap: 2 }}>{[0,1,2].map((d) => <span key={d} style={{ height: 4, flex: 1, borderRadius: 2, background: i === 1 ? "rgba(45,212,191,0.35)" : "rgba(148,194,205,0.16)" }} />)}</div>
        </div>
      ))}
    </div>
  );
}

const WHY = [
  { kind: "orders", title: "Orders to suppliers", text: "Customer orders and supplier purchase orders stay separate but connected, so you always know what to purchase and fulfil next.", more: "Dropship purchasing → fulfilment" },
  { kind: "tracking", title: "Tracking you control", text: "Suppliers and merchants enter real tracking numbers and statuses. No fake live tracking or invented courier feeds.", more: "Shipment events entered by your team" },
  { kind: "isolation", title: "Private by design", text: "Row-level security and server-side ownership checks keep each business's catalogue, customers and finances apart.", more: "Tenant isolation + private KYC storage" },
];

function WhySection() {
  return (
    <section className="th-section" aria-labelledby="why-heading">
      <div className="th-container">
        <Reveal>
          <div className="th-section-head center">
            <Eyebrow>Why TindaHUB</Eyebrow>
            <h2 id="why-heading" className="th-h2">Built for real operations, not a demo</h2>
            <p className="th-lead">The workflows a dropshipping business actually uses, designed as one connected system.</p>
          </div>
        </Reveal>
        <div className="th-why">
          {WHY.map((w, i) => (
            <Reveal key={w.title} delay={i * 110}>
              <article className="th-why-card">
                <div className="th-why-visual" aria-hidden><WhyVisual kind={w.kind} /></div>
                <h3>{w.title}</h3>
                <p>{w.text}</p>
                <p className="th-why-more" style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}><span className="th-eyebrow-dot" aria-hidden />{w.more}</p>
              </article>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Signature interactive platform map                                          */
/* -------------------------------------------------------------------------- */
interface Module { id: string; label: string; icon: LucideIcon; x: number; y: number; title: string; detail: string; route: string; rows: [string, string][] }
const MODULES: Module[] = [
  { id: "products", label: "Products", icon: Package, x: 17, y: 18, title: "Product management", detail: "Create products, variants, custom attributes and pricing methods; publish with stock and category control.", route: "/app/products", rows: [["Catalogue", "Products & variants"], ["Pricing", "Manual / markup"], ["Publishing", "Storefront ready"]] },
  { id: "suppliers", label: "Suppliers", icon: Boxes, x: 83, y: 18, title: "Supplier management", detail: "Register or add suppliers, link supplier costs per variant and send purchase orders directly from customer sales.", route: "/app/suppliers", rows: [["Directory", "Verified suppliers"], ["Costing", "Per-variant supplier cost"], ["Purchase orders", "Linked to orders"]] },
  { id: "orders", label: "Customer orders", icon: ShoppingBag, x: 8, y: 50, title: "Customer orders", detail: "Capture orders from your storefront, confirm and process them, handle returns and keep customers updated.", route: "/app/orders", rows: [["Storefront", "Cart & checkout"], ["Status", "Confirmed → delivered"], ["Returns", "Restock & refund"]] },
  { id: "inventory", label: "Inventory", icon: ClipboardCheck, x: 92, y: 50, title: "Inventory monitoring", detail: "Track stock across warehouse locations with receiving, put-away, picking, packing, transfers and cycle counts.", route: "/app/inventory", rows: [["Stock", "Live availability"], ["Warehouse", "Locations & movements"], ["Alerts", "Low-stock items"]] },
  { id: "payments", label: "Payments", icon: CreditCard, x: 22, y: 84, title: "Payments", detail: "Record COD, bank transfer and sandbox online payments, and configure merchant PayMongo credentials for customer checkout.", route: "/app/payments", rows: [["Methods", "COD / bank / online"], ["Sandbox", "Test-mode checkout"], ["PayMongo", "Per-merchant config"]] },
  { id: "analytics", label: "Analytics", icon: BarChart3, x: 78, y: 84, title: "Business analytics", detail: "Review sales, payables, receivables, top products and operational reports from one dashboard.", route: "/app/reports", rows: [["Dashboard", "Sales & alerts"], ["Reports", "Orders, stock, finance"], ["Export", "CSV reports"]] },
];

function PlatformMap() {
  const [active, setActive] = React.useState<Module>(MODULES[0]);
  return (
    <section className="th-section" aria-labelledby="map-heading" style={{ borderTop: "1px solid var(--h-line)" }}>
      <div className="th-container">
        <Reveal>
          <div className="th-section-head center">
            <Eyebrow>Connected operations</Eyebrow>
            <h2 id="map-heading" className="th-h2">One Platform. Every Operation Connected.</h2>
            <p className="th-lead">More than a storefront — a complete dropshipping management system. Select a module to explore what it does.</p>
          </div>
        </Reveal>
        <Reveal>
          <div className="th-map">
            <div className="th-map-stage" aria-label="Platform modules connected to TindaHUB">
              <svg className="th-map-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                {MODULES.map((m) => <line key={m.id} className="th-map-link" data-active={active.id === m.id} x1="50" y1="50" x2={m.x} y2={m.y} />)}
              </svg>
              <div className="th-map-hub"><Store className="h-7 w-7" aria-hidden /><strong>TindaHUB</strong><span>Platform core</span></div>
              {MODULES.map((m) => (
                <button key={m.id} type="button" className="th-module" aria-pressed={active.id === m.id} onMouseEnter={() => setActive(m)} onFocus={() => setActive(m)} onClick={() => setActive(m)} style={{ left: `${m.x}%`, top: `${m.y}%`, transform: "translate(-50%, -50%)" }}>
                  <m.icon className="h-4 w-4" aria-hidden />{m.label}
                </button>
              ))}
            </div>
            <div className="th-module-pills" role="group" aria-label="Platform modules">
              {MODULES.map((m) => <button key={m.id} type="button" className="th-pill" aria-pressed={active.id === m.id} onClick={() => setActive(m)} style={active.id === m.id ? { borderColor: "var(--h-teal)", color: "var(--h-teal)" } : undefined}>{m.label}</button>)}
            </div>
            <div className="th-map-detail" aria-live="polite">
              <Eyebrow>Module · {active.label}</Eyebrow>
              <h3>{active.title}</h3>
              <p className="th-body">{active.detail}</p>
              <div className="th-map-preview">
                <div className="th-map-preview-head"><span className="th-map-preview-dot" aria-hidden /><span>What's included</span></div>
                {active.rows.map(([a, b]) => <div key={a} className="th-map-preview-row"><span>{a}</span><span>{b}</span></div>)}
              </div>
              <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginTop: "1.1rem" }}>
                <Link to="/register?as=merchant" className="th-btn th-btn-primary th-btn-sm">Start selling <ArrowRight className="h-3.5 w-3.5 th-btn-arrow" aria-hidden /></Link>
                <Link to="/discover" className="th-btn th-btn-ghost th-btn-sm">Discover products</Link>
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Final CTA + Footer                                                          */
/* -------------------------------------------------------------------------- */
function FinalCta() {
  return (
    <section className="th-section" style={{ paddingTop: 0 }} aria-labelledby="cta-heading">
      <div className="th-container">
        <Reveal>
          <div className="th-final">
            <Eyebrow>Start today</Eyebrow>
            <h2 id="cta-heading" className="th-h2" style={{ margin: "1rem auto 0", maxWidth: 720 }}>Ready to grow your business?</h2>
            <p className="th-lead" style={{ maxWidth: 560, margin: "1rem auto 0" }}>Join verified merchants and suppliers on TindaHUB. Your business data stays yours.</p>
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "0.75rem", marginTop: "2rem" }}>
              <Link to="/register?as=merchant" className="th-btn th-btn-primary">Start selling <ArrowRight className="h-4 w-4 th-btn-arrow" aria-hidden /></Link>
              <Link to="/register?as=supplier" className="th-btn th-btn-ghost">Become a supplier</Link>
              <Link to="/discover" className="th-btn th-btn-quiet">Discover products</Link>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="th-footer">
      <div className="th-container">
        <div className="th-footer-grid">
          <div>
            <Brand />
            <p className="th-body" style={{ marginTop: "1rem", maxWidth: 320 }}>A dropshipping management platform connecting customers, merchants and suppliers — with each business's data kept apart.</p>
          </div>
          <div>
            <h4>Explore</h4>
            <ul>
              <li><Link to="/discover">Discover products</Link></li>
              <li><Link to="/register?as=merchant">Start selling</Link></li>
              <li><Link to="/register?as=supplier">Become a supplier</Link></li>
              <li><Link to="/login">Log in</Link></li>
            </ul>
          </div>
          <div>
            <h4>Platform</h4>
            <ul>
              <li><Link to="/security">Security & account</Link></li>
              <li><Link to="/register">Create an account</Link></li>
              <li><Link to="/api-docs/">API documentation</Link></li>
            </ul>
          </div>
        </div>
        <div className="th-footer-bottom"><span>© {new Date().getFullYear()} TindaHUB</span><span>Built for Philippine dropshipping</span></div>
      </div>
    </footer>
  );
}

export default function Landing() {
  return (
    <div className="th-home">
      <SiteHeader />
      <main>
        <Hero />
        <FeaturedProducts />
        <StorySection />
        <WhySection />
        <PlatformMap />
        <FinalCta />
      </main>
      <Footer />
    </div>
  );
}
