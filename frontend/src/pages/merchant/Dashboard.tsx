import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowRight, BadgeCheck, Boxes, Check, CreditCard, Package, ShoppingBag, Store, Users, Wallet } from "lucide-react";
import { get } from "@/lib/api";
import { Button, Card, CardContent, CardHeader, CardTitle, ErrorBox, PageHeader, Spinner, Stat } from "@/components/ui";
import { Chart } from "@/components/Chart";
import { useAuth } from "@/store/auth";
import { num, peso, titleCase } from "@/lib/utils";

export default function Dashboard() {
  const me = useAuth((s) => s.me);
  const q = useQuery({ queryKey: ["m-dashboard"], queryFn: () => get<any>("/m/dashboard"), enabled: me?.tenant?.status === "active" });
  const setup = useQuery({ queryKey: ["m-setup-check"], queryFn: async () => {
    const [sub, ver, store] = await Promise.all([get<any>("/m/subscription"), get<any>("/m/verification"), get<any>("/m/store")]);
    return { verified: ver.application?.status === "approved", subscribed: !!sub.active, published: !!store.is_published, slug: me?.tenant?.slug };
  }, enabled: me?.tenant?.status === "active" });
  if (me?.tenant && me.tenant.status !== "active") return (
    <><PageHeader title="Dashboard" /><Card><CardContent className="p-6 text-sm">Your business account is <strong>{me.tenant.status}</strong>. {me.tenant.status === "pending" ? "A platform administrator needs to approve it before you can start selling. You will be notified." : "Please contact the platform administrator."}</CardContent></Card></>
  );
  if (q.isLoading) return <><PageHeader title="Dashboard" description={`Overview of ${me?.tenant?.name ?? "your business"}`} /><div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0,1,2,3,4,5,6,7].map((i) => <div key={i} className="th-skeleton h-28" />)}</div></>;
  if (q.isError) return <ErrorBox error={q.error} retry={() => void q.refetch()} />;
  const d = q.data;
  const days: any[] = d.daily_sales;
  return (
    <>
      <PageHeader title="Dashboard" description={`Overview of ${me?.tenant?.name ?? "your business"}`} actions={<Button asChild variant="outline" size="sm"><Link to="/app/orders/new">New order <ArrowRight className="h-3.5 w-3.5" /></Link></Button>} />
      {setup.data && !(setup.data.verified && setup.data.subscribed && setup.data.published) && (
        <Card className="mb-5 overflow-hidden border-primary/25">
          <div className="h-1 bg-gradient-to-r from-primary to-emerald-400" />
          <CardContent className="p-4 sm:p-5">
            <p className="flex items-center gap-2 text-sm font-semibold"><BadgeCheck className="h-4 w-4 text-primary" />Finish setting up to appear in Discover</p>
            <p className="mt-1 text-xs text-muted-foreground">Complete these steps in order; each one unlocks the next.</p>
            <ol className="mt-3 grid gap-2 sm:grid-cols-3">
              {[
                { done: setup.data.verified, label: "1. Verify business", hint: "Identity + DTI/SEC", to: "/app/verification" },
                { done: setup.data.subscribed, label: "2. Activate plan", hint: "PayMongo subscription", to: "/app/subscription" },
                { done: setup.data.published, label: "3. Publish store", hint: "Appear in Discover", to: "/app/settings" },
              ].map((s) => (
                <li key={s.label}>
                  <Link to={s.to} className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-xs transition ${s.done ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300" : "border-border bg-muted/30 hover:border-primary/40"}`}>
                    <span><span className="block font-semibold">{s.label}</span><span className="text-muted-foreground">{s.hint}</span></span>
                    {s.done ? <Check className="h-4 w-4 shrink-0" /> : <ArrowRight className="h-4 w-4 shrink-0 text-primary" />}
                  </Link>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Sales today" value={peso(d.sales_today)} icon={Wallet} />
        <Stat label="Sales (30 days)" value={peso(d.sales_30d)} hint={`${d.orders_30d} online orders`} icon={ShoppingBag} />
        <Stat label="Supplier payables" value={peso(d.payables_due)} icon={CreditCard} />
        <Stat label="Receivables" value={peso(d.receivables_due)} icon={Wallet} />
        <Stat label="Active products" value={d.products} icon={Package} />
        <Stat label="Low-stock items" value={<Link className={num(d.low_stock) ? "text-destructive" : ""} to="/app/inventory?low=true">{d.low_stock}</Link>} icon={Boxes} />
        <Stat label="Customers" value={d.customers} icon={Users} />
        <Stat label="Open support" value={<Link to="/app/crm">{d.open_support}</Link>} hint={`${d.pending_refunds} refunds waiting`} icon={ShoppingBag} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2"><CardHeader><CardTitle>Sales, last 14 days</CardTitle></CardHeader><CardContent>
          <Chart label="Daily sales for the last 14 days" option={{ tooltip: { trigger: "axis" }, grid: { left: 48, right: 12, top: 12, bottom: 28 }, xAxis: { type: "category", data: days.map((x) => String(x.day).slice(5)) }, yAxis: { type: "value" }, series: [{ type: "line", smooth: true, areaStyle: { opacity: 0.12 }, data: days.map((x) => num(x.total)) }] }} />
        </CardContent></Card>
        <Card><CardHeader><CardTitle>Orders by status</CardTitle></CardHeader><CardContent>
          <Chart label="Orders by status" option={{ tooltip: {}, legend: { bottom: 0 }, series: [{ type: "pie", radius: ["45%", "70%"], data: Object.entries(d.orders_by_status).map(([k, v]) => ({ name: titleCase(k), value: v })) }] }} />
        </CardContent></Card>
      </div>
      <Card className="mt-4"><CardHeader><CardTitle>Top products (30 days)</CardTitle></CardHeader><CardContent>
        {d.top_products.length === 0 ? <p className="text-sm text-muted-foreground">No sales yet.</p> : (
          <ul className="divide-y text-sm">{d.top_products.map((p: any) => <li key={p.name} className="flex justify-between py-2"><span>{p.name} <span className="text-muted-foreground">× {p.qty}</span></span><span className="tabular-nums">{peso(p.revenue)}</span></li>)}</ul>
        )}
      </CardContent></Card>
    </>
  );
}
